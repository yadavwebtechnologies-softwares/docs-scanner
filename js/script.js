/* ==========================================
   DOCS SCANNER
   Main Application Controller
   Worker-Based Scanning
   Continuous Scanner Animation
   ========================================== */

"use strict";


/* ==========================================
   1. DOM ELEMENTS
   ========================================== */

const elements = {
    startCameraBtn: document.getElementById("startCameraBtn"),
    imageInput: document.getElementById("imageInput"),
    colorModeBtn: document.getElementById("colorModeBtn"),
    bwModeBtn: document.getElementById("bwModeBtn"),
    scanNowBtn: document.getElementById("scanNowBtn"),
    retakeBtn: document.getElementById("retakeBtn"),
    addPageBtn: document.getElementById("addPageBtn"),
    exportPdfBtn: document.getElementById("exportPdfBtn"),
    resetSessionBtn: document.getElementById("resetSessionBtn"),

    cameraVideo: document.getElementById("cameraVideo"),
    scanStage: document.getElementById("scanStage"),
    paperSheet: document.getElementById("paperSheet"),
    paperPlaceholder: document.getElementById("paperPlaceholder"),
    scanImage: document.getElementById("scanImage"),
    scanBeam: document.getElementById("scanBeam"),
    annotationCanvas: document.getElementById("annotationCanvas"),

    scanStatus: document.getElementById("scanStatus"),
    detectionStatus: document.getElementById("detectionStatus"),

    pageList: document.getElementById("pageList"),
    pageCount: document.getElementById("pageCount"),
    exportPageCount: document.getElementById("exportPageCount"),
    pdfFileSize: document.getElementById("pdfFileSize"),

    toastMessage: document.getElementById("toastMessage")
};


/* ==========================================
   2. APPLICATION STATE
   ========================================== */

const scannerState = {
    mode: "color",

    cameraStream: null,
    cameraActive: false,

    currentSource: null,

    pages: [],
    activePageId: null,

    objectUrls: new Set(),

    isScanning: false,
    nextPageId: 1
};


/* ==========================================
   3. WORKER STATE
   ========================================== */

let scanWorker = null;
let workerJob = null;
let workerRequestId = 0;

const WORKER_TIMEOUT = 120000;


/* ==========================================
   4. VALIDATE APPLICATION
   ========================================== */

function validateElements() {

    const required = [
        "startCameraBtn",
        "imageInput",
        "scanNowBtn",
        "cameraVideo",
        "paperSheet",
        "paperPlaceholder",
        "scanImage",
        "scanBeam",
        "pageList",
        "exportPdfBtn",
        "scanStatus"
    ];

    const missing = required.filter(
        name => !elements[name]
    );

    if (missing.length) {

        console.error(
            "Missing HTML elements:",
            missing
        );

        return false;
    }

    if (!window.Worker) {

        console.error(
            "Web Workers are not supported in this browser."
        );

        return false;
    }

    return true;
}


/* ==========================================
   5. NOTIFICATIONS
   ========================================== */

let toastTimer;

function showToast(message, duration = 3000) {

    const toast = elements.toastMessage;

    if (!toast) return;

    toast.textContent = message;
    toast.classList.add("show");

    clearTimeout(toastTimer);

    toastTimer = setTimeout(() => {
        toast.classList.remove("show");
    }, duration);
}


/* ==========================================
   6. STATUS MANAGEMENT
   ========================================== */

function setStatus(message, detail = "") {

    if (elements.scanStatus) {

        const dot = document.createElement("span");

        dot.className = "status-dot";

        elements.scanStatus.replaceChildren(
            dot,
            document.createTextNode(message)
        );
    }

    if (elements.detectionStatus && detail) {

        elements.detectionStatus.textContent = detail;

    }
}


/* ==========================================
   7. TEMPORARY MEMORY MANAGEMENT
   ========================================== */

function createTemporaryUrl(blob) {

    if (!(blob instanceof Blob)) {
        throw new Error("Invalid image data.");
    }

    const url = URL.createObjectURL(blob);

    scannerState.objectUrls.add(url);

    return url;
}


function releaseTemporaryUrl(url) {

    if (!url) return;

    if (scannerState.objectUrls.has(url)) {

        URL.revokeObjectURL(url);

        scannerState.objectUrls.delete(url);
    }
}


function clearPendingSource() {

    const source = scannerState.currentSource;

    if (source?.url) {
        releaseTemporaryUrl(source.url);
    }

    scannerState.currentSource = null;
}


/* ==========================================
   8. WORKER CREATION
   ========================================== */

function createScanWorker() {

    if (scanWorker) {
        return scanWorker;
    }

    if (!window.Worker) {
        throw new Error("Web Worker support unavailable.");
    }

    try {

        const workerUrl = new URL(
            "js/scan-worker.js",
            document.baseURI
        );

        scanWorker = new Worker(workerUrl);

        scanWorker.onmessage = handleWorkerMessage;

        scanWorker.onerror = handleWorkerError;

        scanWorker.onmessageerror = handleWorkerMessageError;

        return scanWorker;

    } catch (error) {

        console.error("Worker initialization failed:", error);

        scanWorker = null;

        throw new Error(
            "Unable to initialize background scanning."
        );
    }
}


/* ==========================================
   9. WORKER MESSAGE HANDLING
   ========================================== */

function handleWorkerMessage(event) {

    const data = event.data || {};

    // Progress messages update the interface only.
    if (data.type === "progress") {

        setStatus(
            "Scanning Document",
            data.message || "Processing..."
        );

        return;
    }

    if (!workerJob) return;

    if (
        data.id !== undefined &&
        data.id !== workerJob.id
    ) {
        return;
    }

    if (data.type === "success") {

        const job = workerJob;

        workerJob = null;

        clearTimeout(job.timeout);

        job.resolve(data.result);

        return;
    }

    if (data.type === "error") {

        const job = workerJob;

        workerJob = null;

        clearTimeout(job.timeout);

        job.reject(
            new Error(data.message || "Scanning failed.")
        );
    }
}


/* ==========================================
   10. WORKER ERROR HANDLING
   ========================================== */

function handleWorkerError(event) {

    console.error("Worker error:", event);

    if (workerJob) {

        const job = workerJob;

        workerJob = null;

        clearTimeout(job.timeout);

        job.reject(
            new Error(
                event.message || "Background scanning crashed."
            )
        );
    }

    destroyScanWorker();
}


function handleWorkerMessageError(event) {

    console.error("Worker message error:", event);

    if (workerJob) {

        const job = workerJob;

        workerJob = null;

        clearTimeout(job.timeout);

        job.reject(
            new Error("Unable to read worker response.")
        );
    }

    destroyScanWorker();
}


function destroyScanWorker() {

    if (scanWorker) {

        scanWorker.terminate();

        scanWorker = null;
    }
}


/* ==========================================
   11. RUN BACKGROUND SCANNING
   ========================================== */

function runBackgroundScan(blob, mode) {

    return new Promise((resolve, reject) => {

        if (workerJob) {

            reject(
                new Error("Another scanning operation is running.")
            );

            return;
        }

        let worker;

        try {

            worker = createScanWorker();

        } catch (error) {

            reject(error);

            return;
        }

        const id = ++workerRequestId;

        const timeout = setTimeout(() => {

            if (!workerJob || workerJob.id !== id) {
                return;
            }

            const job = workerJob;

            workerJob = null;

            destroyScanWorker();

            job.reject(
                new Error(
                    "Scanning timed out. Please try a smaller image."
                )
            );

        }, WORKER_TIMEOUT);

        workerJob = {
            id,
            resolve,
            reject,
            timeout
        };

        try {

            worker.postMessage({
                id,
                blob,
                mode
            });

        } catch (error) {

            clearTimeout(timeout);

            workerJob = null;

            reject(error);
        }

    });
}


/* ==========================================
   12. CONTINUOUS SCANNER ANIMATION
   ========================================== */

/*
   Start:
   Beam travels from top to bottom and
   bottom to top continuously.

   Stop:
   Only called when worker completes or fails.
*/

function startScanAnimation() {

    const stage = elements.scanStage;

    const beam = elements.scanBeam;

    if (!stage || !beam) return;

    stage.classList.remove("is-scanning");

    // Force CSS animation restart.
    void beam.offsetWidth;

    stage.classList.add("is-scanning");
}


function stopScanAnimation() {

    const stage = elements.scanStage;

    if (!stage) return;

    stage.classList.remove("is-scanning");

}


/* ==========================================
   13. CAMERA MANAGEMENT
   ========================================== */

function stopCamera() {

    if (scannerState.cameraStream) {

        scannerState.cameraStream
            .getTracks()
            .forEach(track => track.stop());
    }

    scannerState.cameraStream = null;

    scannerState.cameraActive = false;

    elements.cameraVideo.pause();

    elements.cameraVideo.srcObject = null;

    elements.cameraVideo.hidden = true;
}


async function startCamera() {

    if (scannerState.isScanning) return;

    if (!navigator.mediaDevices?.getUserMedia) {

        showToast(
            "Camera unavailable. Please upload an image."
        );

        return;
    }

    stopCamera();

    clearPendingSource();

    elements.scanImage.hidden = true;

    elements.paperPlaceholder.hidden = true;

    elements.paperSheet.style.background = "transparent";

    elements.cameraVideo.hidden = false;

    setStatus(
        "Opening Camera",
        "Waiting for camera permission"
    );

    try {

        const stream =
            await navigator.mediaDevices.getUserMedia({

                audio: false,

                video: {
                    facingMode: {
                        ideal: "environment"
                    },

                    width: {
                        ideal: 1920
                    },

                    height: {
                        ideal: 1080
                    }
                }

            });

        scannerState.cameraStream = stream;

        scannerState.cameraActive = true;

        elements.cameraVideo.srcObject = stream;

        await elements.cameraVideo.play();

        elements.scanNowBtn.disabled = false;

        elements.retakeBtn.disabled = false;

        setStatus(
            "Camera Active",
            "Position the complete A4 paper inside the scanning area"
        );

        showToast("Camera is ready.");

    } catch (error) {

        console.error("Camera error:", error);

        stopCamera();

        elements.paperSheet.style.background = "white";

        elements.paperPlaceholder.hidden = false;

        elements.scanNowBtn.disabled = true;

        setStatus(
            "Camera Unavailable",
            "Upload an image to continue"
        );

        if (error.name === "NotAllowedError") {

            showToast("Camera permission denied.");

        } else if (error.name === "NotFoundError") {

            showToast("No camera found.");

        } else {

            showToast(
                "Unable to open camera. Check browser permissions."
            );

        }
    }
}


/* ==========================================
   14. CAMERA CAPTURE
   ========================================== */

async function captureCameraFrame() {

    const video = elements.cameraVideo;

    if (!video.videoWidth || !video.videoHeight) {

        throw new Error("Camera is not ready.");

    }

    const canvas = document.createElement("canvas");

    canvas.width = video.videoWidth;

    canvas.height = video.videoHeight;

    const context = canvas.getContext("2d", {
        alpha: false
    });

    if (!context) {
        throw new Error("Camera capture failed.");
    }

    context.drawImage(
        video,
        0,
        0,
        canvas.width,
        canvas.height
    );

    return new Promise((resolve, reject) => {

        // Lossless capture encoding.
        canvas.toBlob(blob => {

            if (!blob) {

                reject(
                    new Error("Unable to capture camera image.")
                );

                return;
            }

            resolve(blob);

        }, "image/png");

    });
}


/* ==========================================
   15. IMAGE UPLOAD
   ========================================== */

async function handleImageUpload(event) {

    const file = event.target.files?.[0];

    event.target.value = "";

    if (!file) return;

    if (!file.type.startsWith("image/") || !file.size) {

        showToast("Please select a valid image.");

        return;
    }

    if (scannerState.isScanning) return;

    try {

        stopCamera();

        clearPendingSource();

        const bitmap = await createImageBitmap(file, {
            imageOrientation: "from-image"
        });

        const width = bitmap.width;
        const height = bitmap.height;

        bitmap.close();

        const url = createTemporaryUrl(file);

        scannerState.currentSource = {
            blob: file,
            url,
            width,
            height,
            sourceType: "upload"
        };

        elements.scanImage.src = url;

        elements.scanImage.style.objectFit = "contain";

        elements.scanImage.hidden = false;

        elements.paperPlaceholder.hidden = true;

        elements.paperSheet.style.background = "white";

        elements.scanNowBtn.disabled = false;

        elements.retakeBtn.disabled = false;

        setStatus(
            "Image Uploaded",
            `${width} × ${height} pixels · Ready to scan`
        );

        showToast("Image uploaded successfully.");

    } catch (error) {

        console.error(error);

        clearPendingSource();

        showToast("Unable to read selected image.");

    }
}


/* ==========================================
   16. SCAN MODE
   ========================================== */

function setScanMode(mode, notify = true) {

    if (!["color", "bw"].includes(mode)) {
        return;
    }

    if (scannerState.isScanning) return;

    scannerState.mode = mode;

    elements.colorModeBtn.classList.toggle(
        "active",
        mode === "color"
    );

    elements.bwModeBtn.classList.toggle(
        "active",
        mode === "bw"
    );

    if (notify) {

        showToast(
            mode === "color"
                ? "Color scan selected."
                : "Black & White scan selected."
        );
    }
}


/* ==========================================
   17. UPDATE WORKSPACE
   ========================================== */

async function displayPage(page) {

    scannerState.activePageId = page.id;

    elements.scanImage.src = page.url;

    elements.scanImage.style.objectFit = "fill";

    elements.scanImage.hidden = false;

    elements.paperPlaceholder.hidden = true;

    elements.paperSheet.style.background = "white";

    await elements.scanImage.decode();

    if (window.AnnotationEngine) {

        window.AnnotationEngine.activateCurrentPage();
    }
}


/* ==========================================
   18. BUSY STATE
   ========================================== */

function setScanningControls(busy) {

    elements.startCameraBtn.disabled = busy;

    elements.imageInput.disabled = busy;

    elements.scanNowBtn.disabled =
        busy ||
        (!scannerState.cameraActive && !scannerState.currentSource);

    elements.colorModeBtn.disabled = busy;

    elements.bwModeBtn.disabled = busy;

    elements.retakeBtn.disabled = busy ||
        (!scannerState.cameraActive && !scannerState.currentSource);

    elements.addPageBtn.disabled =
        busy || scannerState.pages.length === 0;

    elements.resetSessionBtn.disabled = busy;

    elements.exportPdfBtn.disabled =
        busy || scannerState.pages.length === 0;

}


/* ==========================================
   19. MAIN SCANNING WORKFLOW
   ========================================== */

async function scanDocument() {

    if (scannerState.isScanning) return;

    if (
        !scannerState.cameraActive &&
        !scannerState.currentSource
    ) {

        showToast(
            "Open the camera or upload an image first."
        );

        return;
    }

    scannerState.isScanning = true;

    const selectedMode = scannerState.mode;

    let sourceBlob = null;

    let sourceUrl = null;

    setScanningControls(true);

    try {

        /* STEP 1: CAPTURE SOURCE */

        setStatus(
            "Capturing Document",
            "Preparing full-resolution image"
        );

        if (scannerState.cameraActive) {

            sourceBlob = await captureCameraFrame();

        } else {

            sourceBlob = scannerState.currentSource.blob;

            sourceUrl = scannerState.currentSource.url;

        }

        if (!(sourceBlob instanceof Blob)) {

            throw new Error("Invalid image source.");

        }


        /* STEP 2: START CONTINUOUS ANIMATION */

        setStatus(
            "Scanning Document",
            "Detecting paper edges and processing image"
        );

        // The beam keeps moving while the worker is busy.
        startScanAnimation();


        /* STEP 3: SEND IMAGE TO BACKGROUND WORKER */

        let result;

        try {

            result = await runBackgroundScan(
                sourceBlob,
                selectedMode
            );

        } finally {

            // Stop animation only after Worker finishes.
            stopScanAnimation();

        }


        /* STEP 4: VALIDATE WORKER RESULT */

        if (
            !result ||
            !(result.blob instanceof Blob) ||
            result.blob.type !== "image/png"
        ) {

            throw new Error(
                "Worker returned an invalid scanned image."
            );

        }

        if (!result.width || !result.height) {

            throw new Error(
                "Processed image has invalid dimensions."
            );

        }


        /* STEP 5: CREATE TEMPORARY OUTPUT URL */

        setStatus(
            "Preparing Preview",
            "Loading processed A4 document"
        );

        const outputUrl = createTemporaryUrl(result.blob);


        /* STEP 6: CREATE PAGE OBJECT */

        const page = {

            id: scannerState.nextPageId++,

            blob: result.blob,

            processedBlob: result.blob,

            url: outputUrl,

            width: result.width,

            height: result.height,

            mode: selectedMode,

            orientation: result.orientation,

            detection: {
                confidence: result.confidence,
                corners: result.corners
            },

            timestamp: Date.now()

        };


        /* STEP 7: ADD PAGE TO SESSION */

        scannerState.pages.push(page);

        scannerState.activePageId = page.id;


        /* STEP 8: RELEASE ORIGINAL SOURCE */

        if (sourceUrl) {

            releaseTemporaryUrl(sourceUrl);

        }

        scannerState.currentSource = null;

        stopCamera();


        /* STEP 9: DISPLAY PROCESSED SCAN */

        await displayPage(page);

        renderPages();

        updatePageInformation();


        /* STEP 10: COMPLETE */

        const size = window.ScannerUtils
            ? window.ScannerUtils.formatBytes(result.size)
            : `${result.size} Bytes`;

        setStatus(
            "Scan Complete",
            `A4 ${result.orientation} · ${result.width} × ${result.height} · ${size}`
        );

        showToast("Document scanned successfully.");

    } catch (error) {

        // Ensure a failed scan never leaves the beam running.
        stopScanAnimation();

        console.error(
            "Scanning pipeline error:",
            error
        );

        setStatus(
            "Scanning Failed",
            error.message
        );

        showToast(
            error.message || "Scanning failed.",
            4500
        );

        // Keep the source for retry.
        if (sourceUrl && scannerState.currentSource) {

            elements.scanImage.hidden = false;

        }

    } finally {

        scannerState.isScanning = false;

        stopScanAnimation();

        setScanningControls(false);

        updatePageInformation();

    }
}


/* ==========================================
   20. PAGE THUMBNAILS
   ========================================== */

function createPageThumbnail(page, index) {

    const card = document.createElement("div");

    card.className = "page-card";

    card.style.cssText = `
        width:95px;
        padding:7px;
        border:1px solid #e7eaf0;
        border-radius:9px;
        background:white;
        text-align:center;
    `;

    if (page.id === scannerState.activePageId) {

        card.style.border = "2px solid #4169e1";

    }

    const preview = document.createElement("button");

    preview.type = "button";

    preview.style.cssText = `
        width:100%;
        padding:0;
        border:0;
        background:transparent;
        cursor:pointer;
    `;

    const image = document.createElement("img");

    image.src = page.url;

    image.alt = `Scanned page ${index + 1}`;

    image.style.cssText = `
        width:100%;
        height:108px;
        display:block;
        object-fit:contain;
    `;

    const label = document.createElement("span");

    label.textContent = `Page ${index + 1}`;

    label.style.cssText = `
        display:block;
        margin-top:7px;
        font-size:10px;
        color:#758096;
    `;

    preview.append(image, label);

    preview.addEventListener("click", () => {
        selectPage(page.id);
    });

    const remove = document.createElement("button");

    remove.type = "button";

    remove.textContent = "×";

    remove.title = "Delete page";

    remove.style.cssText = `
        width:28px;
        height:25px;
        margin-top:7px;
        border:0;
        border-radius:5px;
        background:#fff0f0;
        color:#d64b4b;
        cursor:pointer;
    `;

    remove.addEventListener("click", () => {
        removePage(page.id);
    });

    card.append(preview, remove);

    return card;
}


/* ==========================================
   21. RENDER PAGES
   ========================================== */

function renderPages() {

    const container = elements.pageList;

    container.replaceChildren();

    if (!scannerState.pages.length) {

        const empty = document.createElement("div");

        empty.className = "empty-pages";

        empty.textContent =
            "Your scanned pages will appear here.";

        container.appendChild(empty);

        return;
    }

    scannerState.pages.forEach((page, index) => {

        container.appendChild(
            createPageThumbnail(page, index)
        );

    });

}


/* ==========================================
   22. PAGE SELECTION
   ========================================== */

async function selectPage(pageId) {

    if (scannerState.isScanning) return;

    const page = scannerState.pages.find(
        item => item.id === pageId
    );

    if (!page) return;

    stopCamera();

    clearPendingSource();

    try {

        await displayPage(page);

        setScanMode(page.mode, false);

        renderPages();

        setScanningControls(false);

        setStatus(
            `Page ${scannerState.pages.indexOf(page) + 1}`,
            `${page.width} × ${page.height} pixels · ${page.mode.toUpperCase()}`
        );

    } catch (error) {

        console.error(error);

        showToast("Unable to display selected page.");

    }

}


/* ==========================================
   23. REMOVE PAGE
   ========================================== */

function removePage(pageId) {

    if (scannerState.isScanning) return;

    const index = scannerState.pages.findIndex(
        page => page.id === pageId
    );

    if (index === -1) return;

    const page = scannerState.pages[index];

    scannerState.pages.splice(index, 1);

    releaseTemporaryUrl(page.url);

    if (window.AnnotationEngine) {

        window.AnnotationEngine.removePage(pageId);

    }

    if (scannerState.activePageId === pageId) {

        scannerState.activePageId = null;

        if (scannerState.pages.length) {

            const nextPage =
                scannerState.pages[
                    Math.min(index, scannerState.pages.length - 1)
                ];

            selectPage(nextPage.id);

        } else {

            resetPreviewElements();

            setStatus(
                "Ready to Scan",
                "Waiting for document"
            );

        }

    }

    renderPages();

    updatePageInformation();

    showToast("Page removed.");

}


/* ==========================================
   24. REORDER PAGES
   ========================================== */

function movePage(pageId, direction) {

    const index = scannerState.pages.findIndex(
        page => page.id === pageId
    );

    const nextIndex = index + direction;

    if (
        index < 0 ||
        nextIndex < 0 ||
        nextIndex >= scannerState.pages.length
    ) {
        return;
    }

    const [page] = scannerState.pages.splice(index, 1);

    scannerState.pages.splice(nextIndex, 0, page);

    renderPages();

    updatePageInformation();

}


/* ==========================================
   25. ADD PAGE
   ========================================== */

function addPage() {

    if (scannerState.isScanning) return;

    resetCurrentPreview();

    startCamera();

}


/* ==========================================
   26. RESET PREVIEW
   ========================================== */

function resetPreviewElements() {

    elements.scanImage.removeAttribute("src");

    elements.scanImage.hidden = true;

    elements.paperPlaceholder.hidden = false;

    elements.paperSheet.style.background = "white";

    elements.cameraVideo.hidden = true;

    if (elements.annotationCanvas) {

        elements.annotationCanvas.hidden = true;

        const context =
            elements.annotationCanvas.getContext("2d");

        context?.clearRect(
            0,
            0,
            elements.annotationCanvas.width,
            elements.annotationCanvas.height
        );

    }

}


function resetCurrentPreview() {

    if (scannerState.isScanning) return;

    stopCamera();

    clearPendingSource();

    scannerState.activePageId = null;

    resetPreviewElements();

    elements.scanNowBtn.disabled = true;

    elements.retakeBtn.disabled = true;

    setStatus(
        "Ready to Scan",
        "Open camera or upload an image"
    );

}


function retakeDocument() {

    if (scannerState.isScanning) return;

    resetCurrentPreview();

    showToast("Ready for another scan.");

}


/* ==========================================
   27. UPDATE COUNTERS
   ========================================== */

function updatePageInformation() {

    const total = scannerState.pages.length;

    elements.pageCount.textContent =
        `${total} ${total === 1 ? "Page" : "Pages"}`;

    elements.exportPageCount.textContent = total;

    elements.addPageBtn.disabled =
        total === 0 || scannerState.isScanning;

    elements.exportPdfBtn.disabled =
        total === 0 || scannerState.isScanning;

}


/* ==========================================
   28. RESET COMPLETE SESSION
   ========================================== */

function resetSession() {

    if (scannerState.isScanning) {

        showToast("Wait for the scan to finish.");

        return;
    }

    stopCamera();

    stopScanAnimation();

    clearPendingSource();

    scannerState.pages.forEach(page => {

        if (window.AnnotationEngine) {

            window.AnnotationEngine.removePage(page.id);

        }

    });

    scannerState.pages = [];

    scannerState.activePageId = null;

    scannerState.nextPageId = 1;

    scannerState.objectUrls.forEach(url => {

        URL.revokeObjectURL(url);

    });

    scannerState.objectUrls.clear();

    if (window.AnnotationEngine) {

        window.AnnotationEngine.clearAll();

    }

    resetPreviewElements();

    renderPages();

    updatePageInformation();

    elements.scanNowBtn.disabled = true;

    elements.retakeBtn.disabled = true;

    elements.pdfFileSize.textContent = "--";

    setScanMode("color", false);

    setStatus(
        "Ready to Scan",
        "Waiting for document"
    );

    showToast("Session cleared successfully.");

}


/* ==========================================
   29. EVENT LISTENERS
   ========================================== */

function attachEventListeners() {

    elements.startCameraBtn.addEventListener(
        "click",
        startCamera
    );

    elements.imageInput.addEventListener(
        "change",
        handleImageUpload
    );

    elements.scanNowBtn.addEventListener(
        "click",
        scanDocument
    );

    elements.colorModeBtn.addEventListener(
        "click",
        () => setScanMode("color")
    );

    elements.bwModeBtn.addEventListener(
        "click",
        () => setScanMode("bw")
    );

    elements.retakeBtn.addEventListener(
        "click",
        retakeDocument
    );

    elements.addPageBtn.addEventListener(
        "click",
        addPage
    );

    elements.resetSessionBtn.addEventListener(
        "click",
        resetSession
    );

}


/* ==========================================
   30. PUBLIC APPLICATION API
   ========================================== */

window.DocsScanner = {

    state: scannerState,

    elements,

    showToast,

    setStatus,

    startCamera,

    stopCamera,

    scanDocument,

    handleImageUpload,

    setScanMode,

    startScanAnimation,

    stopScanAnimation,

    runBackgroundScan,

    renderPages,

    selectPage,

    removePage,

    movePage,

    updatePageInformation,

    resetCurrentPreview,

    resetSession,

    createTemporaryUrl,

    releaseTemporaryUrl

};


/* ==========================================
   31. INITIALIZE APPLICATION
   ========================================== */

function initializeScanner() {

    if (!validateElements()) return;

    attachEventListeners();

    renderPages();

    updatePageInformation();

    stopScanAnimation();

    setStatus(
        "Ready to Scan",
        "Waiting for document"
    );

    console.log(
        "Docs Scanner initialized successfully."
    );

}


initializeScanner();


/* ==========================================
   32. CLEANUP WHEN LEAVING
   ========================================== */

window.addEventListener("pagehide", () => {

    stopCamera();

    stopScanAnimation();

    if (workerJob) {

        clearTimeout(workerJob.timeout);

        workerJob.reject(
            new Error("Page is being closed.")
        );

        workerJob = null;
    }

    destroyScanWorker();

    scannerState.objectUrls.forEach(url => {

        URL.revokeObjectURL(url);

    });

    scannerState.objectUrls.clear();

});


console.log(
    "Docs Scanner initialized with continuous Worker scanning."
);
