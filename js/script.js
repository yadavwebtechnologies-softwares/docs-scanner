/* ==========================================
   DOCS SCANNER
   Main Application Controller
   Integrated Scanning Workflow
   ========================================== */

"use strict";


/* ---------- 1. DOM ELEMENTS ---------- */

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
    scanCanvas: document.getElementById("scanCanvas"),
    annotationCanvas: document.getElementById("annotationCanvas"),

    scanStatus: document.getElementById("scanStatus"),
    detectionStatus: document.getElementById("detectionStatus"),

    pageList: document.getElementById("pageList"),
    pageCount: document.getElementById("pageCount"),
    exportPageCount: document.getElementById("exportPageCount"),
    pdfFileSize: document.getElementById("pdfFileSize"),

    toastMessage: document.getElementById("toastMessage")
};


/* ---------- 2. APPLICATION STATE ---------- */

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


/* ---------- 3. VALIDATE DEPENDENCIES ---------- */

function validateElements() {

    const required = [
        "startCameraBtn",
        "imageInput",
        "scanNowBtn",
        "cameraVideo",
        "paperSheet",
        "paperPlaceholder",
        "scanImage",
        "pageList",
        "exportPdfBtn"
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

    const dependencies = [
        "DocumentDetection",
        "ImageProcessing"
    ];

    const missingEngines = dependencies.filter(
        name => !window[name]
    );

    if (missingEngines.length) {

        console.error(
            "Missing scanning engines:",
            missingEngines
        );

        return false;
    }

    return true;
}


/* ---------- 4. NOTIFICATIONS ---------- */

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


/* ---------- 5. STATUS MANAGEMENT ---------- */

function setStatus(message, detail = "") {

    const status = elements.scanStatus;

    if (status) {

        const dot = document.createElement("span");

        dot.className = "status-dot";

        status.replaceChildren(
            dot,
            document.createTextNode(message)
        );
    }

    if (elements.detectionStatus && detail) {
        elements.detectionStatus.textContent = detail;
    }
}


/* ---------- 6. TEMPORARY URL MANAGEMENT ---------- */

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


/* ---------- 7. CAMERA MANAGEMENT ---------- */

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

    if (
        !navigator.mediaDevices ||
        !navigator.mediaDevices.getUserMedia
    ) {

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
            "Position the complete A4 paper inside the frame"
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
            "Try uploading a document image"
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


/* ---------- 8. CAMERA CAPTURE ---------- */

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

        canvas.toBlob(blob => {

            if (!blob) {

                reject(
                    new Error("Unable to capture camera image.")
                );

                return;
            }

            resolve(blob);

        }, "image/jpeg", 0.98);

    });
}


/* ---------- 9. SOURCE MANAGEMENT ---------- */

function clearPendingSource() {

    if (scannerState.currentSource?.url) {

        releaseTemporaryUrl(
            scannerState.currentSource.url
        );
    }

    scannerState.currentSource = null;
}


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

        if (context) {

            context.clearRect(
                0,
                0,
                elements.annotationCanvas.width,
                elements.annotationCanvas.height
            );
        }
    }

}


/* ---------- 10. IMAGE UPLOAD ---------- */

async function handleImageUpload(event) {

    const file = event.target.files?.[0];

    // Allow the same image to be selected again.
    event.target.value = "";

    if (!file) return;

    if (!file.type.startsWith("image/")) {

        showToast("Please select a valid image.");

        return;
    }

    if (file.size === 0) {

        showToast("The selected image is empty.");

        return;
    }

    try {

        stopCamera();
        clearPendingSource();

        const url = createTemporaryUrl(file);

        const bitmap = await createImageBitmap(file, {
            imageOrientation: "from-image"
        });

        const width = bitmap.width;
        const height = bitmap.height;

        bitmap.close();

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
            `${width} × ${height} pixels · Ready for A4 detection`
        );

        showToast("Image uploaded successfully.");

    } catch (error) {

        console.error(error);

        clearPendingSource();

        showToast(
            "Unable to read this image. Try another image."
        );

    }
}


/* ---------- 11. SCAN MODE ---------- */

function setScanMode(mode, notify = true) {

    if (!["color", "bw"].includes(mode)) {
        return;
    }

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
                ? "Color scanning selected."
                : "Black & White scanning selected."
        );
    }
}


/* ---------- 12. SCANNER ANIMATION ---------- */

function playScanAnimation() {

    return new Promise(resolve => {

        const stage = elements.scanStage;
        const beam = elements.scanBeam;

        if (!beam || !stage) {
            resolve();
            return;
        }

        let finished = false;

        let fallbackTimer;

        const finish = () => {

            if (finished) return;

            finished = true;

            clearTimeout(fallbackTimer);

            beam.removeEventListener(
                "animationend",
                finish
            );

            stage.classList.remove("is-scanning");

            beam.style.animation = "none";
            beam.style.opacity = "0.85";

            resolve();
        };

        stage.classList.add("is-scanning");

        beam.style.animation = "none";

        // Restart the vertical scanning animation.
        void beam.offsetWidth;

        beam.style.animation =
            "scanSweep 1.8s ease-in-out 2 alternate forwards";

        beam.style.opacity = "1";

        beam.addEventListener(
            "animationend",
            finish
        );

        fallbackTimer = setTimeout(finish, 4500);

    });
}


/* ---------- 13. WAIT FOR NEXT FRAME ---------- */

function nextFrame() {

    return new Promise(resolve => {
        requestAnimationFrame(resolve);
    });
}


/* ---------- 14. UPDATE WORKSPACE IMAGE ---------- */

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


/* ---------- 15. MAIN SCANNING ENGINE ---------- */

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

    elements.scanNowBtn.disabled = true;

    let inputBlob = null;

    try {

        /* STEP 1: GET SOURCE IMAGE */

        setStatus(
            "Capturing Document",
            "Preparing original image"
        );

        if (scannerState.cameraActive) {

            inputBlob = await captureCameraFrame();

        } else {

            inputBlob = scannerState.currentSource.blob;

        }

        if (!(inputBlob instanceof Blob)) {
            throw new Error("Invalid document image.");
        }


        /* STEP 2: DOCUMENT DETECTION */

        setStatus(
            "Detecting A4 Paper",
            "Finding paper boundaries and four corners"
        );

        await nextFrame();

        const detection =
            await window.DocumentDetection.detectA4(inputBlob);

        if (!detection.detected) {

            setStatus(
                "Document Not Detected",
                detection.message
            );

            showToast(
                "A4 paper not detected. Place the complete paper on a contrasting background and try again.",
                4500
            );

            if (scannerState.cameraActive) {
                elements.scanNowBtn.disabled = false;
            } else {
                elements.scanNowBtn.disabled = false;
            }

            return;
        }


        /* STEP 3: SHOW DETECTION RESULT */

        setStatus(
            "Document Detected",
            `${detection.orientation.toUpperCase()} · Confidence ${(detection.confidence * 100).toFixed(0)}%`
        );

        await nextFrame();


        /* STEP 4: SCAN ANIMATION */

        setStatus(
            "Scanning Document",
            "Correcting perspective and cropping paper"
        );

        await playScanAnimation();


        /* STEP 5: IMAGE PROCESSING */

        setStatus(
            "Enhancing Document",
            scannerState.mode === "color"
                ? "Applying Color Scan processing"
                : "Applying Black & White processing"
        );

        await nextFrame();

        const result =
            await window.ImageProcessing.processDocument(
                inputBlob,
                detection,
                scannerState.mode
            );

        if (!result.success || !(result.blob instanceof Blob)) {

            throw new Error(
                "Document image processing failed."
            );
        }


        /* STEP 6: CREATE TEMPORARY OUTPUT URL */

        const outputUrl =
            createTemporaryUrl(result.blob);


        /* STEP 7: CREATE PAGE */

        const page = {

            id: scannerState.nextPageId++,

            blob: result.blob,

            processedBlob: result.blob,

            url: outputUrl,

            width: result.width,

            height: result.height,

            mode: scannerState.mode,

            orientation: detection.orientation,

            detection: {
                confidence: detection.confidence,
                corners: detection.corners
            },

            timestamp: Date.now()

        };


        /* STEP 8: ADD TO PAGE LIST */

        scannerState.pages.push(page);

        scannerState.currentSource = null;

        // Original uploaded image is no longer needed.
        if (scannerState.cameraActive) {
            stopCamera();
        }

        // Release the uploaded source URL, if present.
        clearPendingSource();


        /* STEP 9: DISPLAY FINAL SCAN */

        await displayPage(page);

        renderPages();

        updatePageInformation();

        elements.scanNowBtn.disabled = true;
        elements.retakeBtn.disabled = false;
        elements.addPageBtn.disabled = false;
        elements.exportPdfBtn.disabled = false;


        /* STEP 10: COMPLETION */

        const fileSize = window.ScannerUtils
            ? window.ScannerUtils.formatBytes(result.size)
            : `${result.size} Bytes`;

        setStatus(
            "Scan Complete",
            `A4 ${detection.orientation} · ${fileSize} · ${scannerState.mode.toUpperCase()}`
        );

        showToast("Document scanned successfully.");

    } catch (error) {

        console.error(
            "Scanning pipeline error:",
            error
        );

        setStatus(
            "Scanning Failed",
            error.message
        );

        showToast(
            error.message || "Unable to scan document.",
            4500
        );

        elements.scanNowBtn.disabled =
            !scannerState.cameraActive &&
            !scannerState.currentSource;

    } finally {

        scannerState.isScanning = false;

        updatePageInformation();

    }

}


/* ---------- 16. PAGE THUMBNAIL ---------- */

function createPageThumbnail(page, index) {

    const card = document.createElement("div");

    card.className = "page-card";

    card.style.cssText = `
        width: 95px;
        padding: 7px;
        border: 1px solid #e7eaf0;
        border-radius: 9px;
        background: white;
        text-align: center;
    `;

    if (page.id === scannerState.activePageId) {

        card.style.border = "2px solid #4169e1";

    }

    const preview = document.createElement("button");

    preview.type = "button";

    preview.setAttribute(
        "aria-label",
        `Select page ${index + 1}`
    );

    preview.style.cssText = `
        width: 100%;
        padding: 0;
        border: 0;
        background: transparent;
        cursor: pointer;
    `;

    const image = document.createElement("img");

    image.src = page.url;
    image.alt = `Scanned page ${index + 1}`;

    image.style.cssText = `
        width: 100%;
        height: 108px;
        object-fit: contain;
        display: block;
    `;

    const label = document.createElement("span");

    label.textContent = `Page ${index + 1}`;

    label.style.cssText = `
        display: block;
        margin-top: 7px;
        font-size: 10px;
        font-weight: 650;
        color: #758096;
    `;

    preview.append(image, label);

    preview.addEventListener("click", () => {
        selectPage(page.id);
    });

    const controls = document.createElement("div");

    controls.style.cssText = `
        display: flex;
        justify-content: center;
        gap: 5px;
        margin-top: 8px;
    `;

    const remove = document.createElement("button");

    remove.type = "button";
    remove.textContent = "×";

    remove.title = "Delete page";

    remove.style.cssText = `
        width: 28px;
        height: 25px;
        color: #d64b4b;
        background: #fff0f0;
        border: 0;
        border-radius: 5px;
        cursor: pointer;
    `;

    remove.addEventListener("click", () => {
        removePage(page.id);
    });

    controls.append(remove);

    card.append(preview, controls);

    return card;
}


/* ---------- 17. RENDER PAGE LIST ---------- */

function renderPages() {

    const container = elements.pageList;

    container.replaceChildren();

    if (scannerState.pages.length === 0) {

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


/* ---------- 18. SELECT PAGE ---------- */

async function selectPage(pageId) {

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

        elements.scanNowBtn.disabled = true;
        elements.retakeBtn.disabled = true;
        elements.addPageBtn.disabled = false;

        setStatus(
            `Page ${scannerState.pages.indexOf(page) + 1}`,
            `${page.width} × ${page.height} pixels · ${page.mode.toUpperCase()}`
        );

    } catch (error) {

        console.error(error);

        showToast("Unable to display selected page.");

    }

}


/* ---------- 19. REMOVE PAGE ---------- */

function removePage(pageId) {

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

        if (scannerState.pages.length > 0) {

            selectPage(
                scannerState.pages[
                    Math.min(index, scannerState.pages.length - 1)
                ].id
            );

        } else {

            resetPreviewElements();

            elements.scanNowBtn.disabled = true;
            elements.retakeBtn.disabled = true;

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


/* ---------- 20. REORDER PAGES ---------- */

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


/* ---------- 21. ADD NEW PAGE ---------- */

function addPage() {

    if (scannerState.isScanning) return;

    resetCurrentPreview();

    startCamera();

}


/* ---------- 22. RESET CURRENT PREVIEW ---------- */

function resetCurrentPreview() {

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


/* ---------- 23. RETAKE DOCUMENT ---------- */

function retakeDocument() {

    resetCurrentPreview();

    showToast("Ready for another scan.");

}


/* ---------- 24. UPDATE COUNTERS ---------- */

function updatePageInformation() {

    const total = scannerState.pages.length;

    const label =
        `${total} ${total === 1 ? "Page" : "Pages"}`;

    elements.pageCount.textContent = label;

    elements.exportPageCount.textContent = total;

    elements.addPageBtn.disabled = total === 0;

    elements.exportPdfBtn.disabled = total === 0;

}


/* ---------- 25. CLEAR ALL SESSION DATA ---------- */

function resetSession() {

    stopCamera();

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


/* ---------- 26. MODE BUTTON EVENTS ---------- */

function initializeModeButtons() {

    elements.colorModeBtn.addEventListener(
        "click",
        () => setScanMode("color")
    );

    elements.bwModeBtn.addEventListener(
        "click",
        () => setScanMode("bw")
    );

}


/* ---------- 27. ANNOTATION INTEGRATION ---------- */

function initializeAnnotationEvents() {

    if (!window.AnnotationEngine) {

        console.warn(
            "Annotation Engine not available."
        );

    }

    // The annotation engine manages its own toolbar
    // and drawing events. No duplicate listeners here.

}


/* ---------- 28. APPLICATION EVENTS ---------- */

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

    initializeModeButtons();

    initializeAnnotationEvents();

}


/* ---------- 29. PUBLIC APPLICATION API ---------- */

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


/* ---------- 30. INITIALIZE APPLICATION ---------- */

function initializeScanner() {

    if (!validateElements()) return;

    attachEventListeners();

    renderPages();

    updatePageInformation();

    setStatus(
        "Ready to Scan",
        "Waiting for document"
    );

    elements.scanBeam.style.animation = "none";

    console.log(
        "Docs Scanner initialized successfully."
    );

}


initializeScanner();


/* ---------- 31. CLEANUP ON PAGE EXIT ---------- */

window.addEventListener("pagehide", () => {

    stopCamera();

    scannerState.objectUrls.forEach(url => {
        URL.revokeObjectURL(url);
    });

    scannerState.objectUrls.clear();

});


console.log("Docs Scanner Main Controller loaded.");
