
/* ==========================================
   DOCS SCANNER
   Main Application Controller
   Vanilla JavaScript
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


/* ---------- 3. VALIDATE APPLICATION ---------- */

function validateElements() {
    const requiredElements = [
        "startCameraBtn",
        "imageInput",
        "scanNowBtn",
        "cameraVideo",
        "paperSheet",
        "scanImage"
    ];

    const missing = requiredElements.filter(
        id => !elements[id]
    );

    if (missing.length > 0) {
        console.error(
            "Docs Scanner: Missing HTML elements:",
            missing
        );

        return false;
    }

    return true;
}


/* ---------- 4. NOTIFICATIONS ---------- */

let toastTimer = null;

function showToast(message, duration = 2800) {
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

function setStatus(message, detectionMessage = "") {
    if (elements.scanStatus) {
        elements.scanStatus.innerHTML = `
            <span class="status-dot"></span>
            ${message}
        `;
    }

    if (elements.detectionStatus && detectionMessage) {
        elements.detectionStatus.textContent =
            detectionMessage;
    }
}


/* ---------- 6. OBJECT URL MANAGEMENT ---------- */

function createTemporaryUrl(blob) {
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

async function startCamera() {

    if (!navigator.mediaDevices?.getUserMedia) {
        showToast(
            "Camera is not supported in this browser. Please upload an image."
        );
        return;
    }

    stopCamera();

    try {
        setStatus("Opening Camera", "Requesting camera access");

        const stream = await navigator.mediaDevices.getUserMedia({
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
        elements.cameraVideo.hidden = false;

        await elements.cameraVideo.play();

        // Reveal live camera through the A4 guide.
        elements.paperSheet.style.background = "transparent";

        elements.paperPlaceholder.hidden = true;
        elements.scanImage.hidden = true;

        elements.scanNowBtn.disabled = false;
        elements.retakeBtn.disabled = false;

        elements.scanStage.classList.remove("is-scanning");

        setStatus(
            "Camera Active",
            "Position the A4 document inside the scanning guide"
        );

        showToast("Camera is ready.");

    } catch (error) {

        console.error("Camera error:", error);

        scannerState.cameraActive = false;
        scannerState.cameraStream = null;

        elements.cameraVideo.hidden = true;

        elements.paperSheet.style.background = "white";

        setStatus(
            "Camera Unavailable",
            "Upload an image to continue"
        );

        if (error.name === "NotAllowedError") {
            showToast("Camera permission was denied.");
        } else if (error.name === "NotFoundError") {
            showToast("No camera was found on this device.");
        } else {
            showToast("Unable to open camera. Please try uploading an image.");
        }
    }
}


function stopCamera() {

    if (scannerState.cameraStream) {

        scannerState.cameraStream
            .getTracks()
            .forEach(track => track.stop());

        scannerState.cameraStream = null;
    }

    scannerState.cameraActive = false;

    if (elements.cameraVideo) {
        elements.cameraVideo.pause();
        elements.cameraVideo.srcObject = null;
        elements.cameraVideo.hidden = true;
    }
}


/* ---------- 8. CAMERA CAPTURE ---------- */

function captureCameraFrame() {

    const video = elements.cameraVideo;

    if (!video.videoWidth || !video.videoHeight) {
        throw new Error("Camera image is not ready.");
    }

    const canvas = document.createElement("canvas");

    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;

    const context = canvas.getContext("2d", {
        alpha: false
    });

    if (!context) {
        throw new Error("Unable to initialize image capture.");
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
                reject(new Error("Camera capture failed."));
                return;
            }

            resolve(blob);

        }, "image/jpeg", 0.98);

    });
}


/* ---------- 9. IMAGE LOADING ---------- */

function loadImageDimensions(url) {

    return new Promise((resolve, reject) => {

        const image = new Image();

        image.onload = () => {

            resolve({
                width: image.naturalWidth,
                height: image.naturalHeight
            });

        };

        image.onerror = () => {
            reject(new Error("Unable to read the image."));
        };

        image.src = url;
    });
}


async function handleImageUpload(event) {

    const file = event.target.files?.[0];

    // Allow selecting the same file again.
    event.target.value = "";

    if (!file) return;

    if (!file.type.startsWith("image/")) {
        showToast("Please select a valid image.");
        return;
    }

    stopCamera();

    try {

        const url = createTemporaryUrl(file);

        const dimensions = await loadImageDimensions(url);

        scannerState.currentSource = {
            url,
            blob: file,
            width: dimensions.width,
            height: dimensions.height,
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
            "Image Loaded",
            `${dimensions.width} × ${dimensions.height} pixels`
        );

        showToast("Image uploaded successfully.");

    } catch (error) {

        console.error(error);

        showToast("Unable to load this image.");

    }
}


/* ---------- 10. SCAN MODE ---------- */

function setScanMode(mode) {

    if (!["color", "bw"].includes(mode)) return;

    scannerState.mode = mode;

    elements.colorModeBtn.classList.toggle(
        "active",
        mode === "color"
    );

    elements.bwModeBtn.classList.toggle(
        "active",
        mode === "bw"
    );

    showToast(
        mode === "color"
            ? "Color scan selected."
            : "Black & White scan selected."
    );
}


/* ---------- 11. SCAN ANIMATION ---------- */

function playScanAnimation() {

    return new Promise(resolve => {

        const stage = elements.scanStage;
        const beam = elements.scanBeam;

        if (!beam) {
            resolve();
            return;
        }

        stage.classList.add("is-scanning");

        beam.style.animation = "none";

        // Restart animation from the top.
        void beam.offsetWidth;

        beam.style.animation =
            "scanSweep 1.8s ease-in-out 2 alternate forwards";

        beam.style.opacity = "1";

        const finish = () => {

            stage.classList.remove("is-scanning");

            beam.style.animation = "none";
            beam.style.opacity = "0.85";

            resolve();
        };

        beam.addEventListener(
            "animationend",
            finish,
            { once: true }
        );

        // Safety fallback if animation is interrupted.
        setTimeout(finish, 4300);

    });
}


/* ---------- 12. CREATE SCANNED PAGE ---------- */

async function scanDocument() {

    if (scannerState.isScanning) return;

    scannerState.isScanning = true;

    elements.scanNowBtn.disabled = true;

    let source = scannerState.currentSource;

    try {

        // Capture a fresh image when camera is active.
        if (scannerState.cameraActive) {

            setStatus("Capturing", "Capturing camera image");

            const blob = await captureCameraFrame();

            const url = createTemporaryUrl(blob);

            source = {
                url,
                blob,
                width: elements.cameraVideo.videoWidth,
                height: elements.cameraVideo.videoHeight,
                sourceType: "camera"
            };

        }

        if (!source) {
            showToast("Open the camera or upload an image first.");
            return;
        }

        setStatus("Scanning", "Processing document preview");

        await playScanAnimation();

        // Preserve source temporarily.
        scannerState.currentSource = source;

        elements.scanImage.src = source.url;
        elements.scanImage.style.objectFit = "contain";
        elements.scanImage.hidden = false;

        elements.paperPlaceholder.hidden = true;
        elements.paperSheet.style.background = "white";

        stopCamera();

        // Keep the actual page in browser memory.
        const page = {
            id: scannerState.nextPageId++,
            blob: source.blob,
            url: source.url,
            mode: scannerState.mode,
            width: source.width,
            height: source.height,
            timestamp: Date.now()
        };

        scannerState.pages.push(page);

        scannerState.activePageId = page.id;

        renderPages();
        updatePageInformation();

        elements.addPageBtn.disabled = false;

        setStatus(
            "Scan Captured",
            "Page captured - automatic processing engine will be applied next"
        );

        showToast("Page captured successfully.");

    } catch (error) {

        console.error("Scan error:", error);

        setStatus("Scan Failed", "Please try again");

        showToast("Unable to capture the document.");

    } finally {

        scannerState.isScanning = false;

        elements.scanNowBtn.disabled =
            !scannerState.currentSource;

    }
}


/* ---------- 13. PAGE LIST ---------- */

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

        const item = document.createElement("button");

        item.type = "button";
        item.className = "page-thumbnail";

        item.style.cssText = `
            width: 82px;
            padding: 7px;
            background: white;
            border: 1px solid #e7eaf0;
            border-radius: 8px;
            text-align: center;
        `;

        if (page.id === scannerState.activePageId) {
            item.style.border = "2px solid #4169e1";
        }

        const image = document.createElement("img");

        image.src = page.url;
        image.alt = `Scanned page ${index + 1}`;

        image.style.cssText = `
            width: 100%;
            height: 94px;
            object-fit: contain;
            display: block;
        `;

        const label = document.createElement("span");

        label.textContent = `Page ${index + 1}`;

        label.style.cssText = `
            display: block;
            margin-top: 6px;
            font-size: 10px;
            color: #758096;
        `;

        item.append(image, label);

        item.addEventListener("click", () => {

            scannerState.activePageId = page.id;
            scannerState.currentSource = page;

            elements.scanImage.src = page.url;
            elements.scanImage.hidden = false;

            elements.paperPlaceholder.hidden = true;

            elements.scanNowBtn.disabled = false;
            elements.retakeBtn.disabled = false;

            setScanMode(page.mode);

            renderPages();

            setStatus(
                `Page ${index + 1} Selected`,
                `${page.width} × ${page.height} pixels`
            );

        });

        container.appendChild(item);

    });

}


function updatePageInformation() {

    const total = scannerState.pages.length;

    elements.pageCount.textContent =
        `${total} ${total === 1 ? "Page" : "Pages"}`;

    elements.exportPageCount.textContent = total;
}


/* ---------- 14. ADD PAGE ---------- */

function addPage() {

    // Start a fresh capture session for the next page.
    resetCurrentPreview();

    startCamera();
}


/* ---------- 15. RESET CURRENT PREVIEW ---------- */

function resetCurrentPreview() {

    stopCamera();

    scannerState.currentSource = null;

    elements.scanImage.removeAttribute("src");
    elements.scanImage.hidden = true;

    elements.paperPlaceholder.hidden = false;
    elements.paperSheet.style.background = "white";

    elements.scanNowBtn.disabled = true;
    elements.retakeBtn.disabled = true;

    setStatus(
        "Ready to Scan",
        "Open camera or upload an image"
    );
}


/* ---------- 16. CLEAR COMPLETE SESSION ---------- */

function resetSession() {

    stopCamera();

    scannerState.pages = [];
    scannerState.currentSource = null;
    scannerState.activePageId = null;
    scannerState.nextPageId = 1;

    // Release every temporary image URL.
    scannerState.objectUrls.forEach(url => {
        URL.revokeObjectURL(url);
    });

    scannerState.objectUrls.clear();

    resetCurrentPreview();

    renderPages();
    updatePageInformation();

    elements.addPageBtn.disabled = true;
    elements.exportPdfBtn.disabled = true;

    elements.pdfFileSize.textContent = "--";

    setStatus(
        "Ready to Scan",
        "Waiting for document"
    );

    showToast("Scanning session cleared.");
}


/* ---------- 17. RETAKE / RESET ---------- */

function retakeDocument() {

    resetCurrentPreview();

    if (scannerState.pages.length > 0) {
        scannerState.activePageId = null;
        renderPages();
    }

    showToast("Ready for another scan.");
}


/* ---------- 18. ANNOTATION TOOL SELECTION ---------- */

function initializeAnnotationToolbar() {

    const toolButtons = document.querySelectorAll(
        ".tool-button[data-tool]"
    );

    toolButtons.forEach(button => {

        button.addEventListener("click", () => {

            toolButtons.forEach(item => {
                item.classList.remove("active");
            });

            button.classList.add("active");

            const selectedTool = button.dataset.tool;

            document.dispatchEvent(
                new CustomEvent("scanner:annotation-tool", {
                    detail: { tool: selectedTool }
                })
            );

        });

    });

}


/* ---------- 19. APPLICATION EVENTS ---------- */

function attachEventListeners() {

    elements.startCameraBtn.addEventListener(
        "click",
        startCamera
    );

    elements.imageInput.addEventListener(
        "change",
        handleImageUpload
    );

    elements.colorModeBtn.addEventListener(
        "click",
        () => setScanMode("color")
    );

    elements.bwModeBtn.addEventListener(
        "click",
        () => setScanMode("bw")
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

    initializeAnnotationToolbar();

}


/* ---------- 20. PUBLIC SCANNER INTERFACE ---------- */

// Other specialized JavaScript modules can access
// this interface without creating a complex framework.

window.DocsScanner = {

    state: scannerState,

    elements,

    showToast,
    setStatus,

    startCamera,
    stopCamera,

    renderPages,
    updatePageInformation,

    resetCurrentPreview,
    resetSession,

    createTemporaryUrl,
    releaseTemporaryUrl

};


/* ---------- 21. INITIALIZE APPLICATION ---------- */

function initializeScanner() {

    if (!validateElements()) {
        return;
    }

    // Pause scanner animation until an actual scan starts.
    if (elements.scanBeam) {
        elements.scanBeam.style.animation = "none";
    }

    attachEventListeners();

    renderPages();
    updatePageInformation();

    setStatus(
        "Ready to Scan",
        "Waiting for document"
    );

    console.log("Docs Scanner initialized successfully.");

}


// Start application after HTML is ready.
initializeScanner();


// Release camera and image resources when leaving the page.
window.addEventListener("pagehide", () => {

    stopCamera();

    scannerState.objectUrls.forEach(url => {
        URL.revokeObjectURL(url);
    });

    scannerState.objectUrls.clear();

});
