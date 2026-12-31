
/* ==========================================
   DOCS SCANNER
   Robust Background Scanning Worker
   OpenCV + A4 Detection + Image Processing
   ========================================== */

"use strict";


/* ==========================================
   1. OPENCV CONFIGURATION
   ========================================== */

// Pin a known OpenCV version instead of using
// the automatically changing 4.x endpoint.

const OPENCV_JS_URL =
    "https://docs.opencv.org/4.10.0/opencv.js";

const OPENCV_BASE_URL =
    new URL(".", OPENCV_JS_URL).href;

const MAX_DETECTION_SIZE = 1400;

const MAX_IMAGE_PIXELS = 60000000;

const MIN_DOCUMENT_AREA = 0.12;

const MIN_CONFIDENCE = 0.40;

const OPENCV_TIMEOUT = 60000;

let cvPromise = null;
let cvAPI = null;


/* ==========================================
   2. PROGRESS REPORTING
   ========================================== */

let currentJobId = null;

function reportProgress(stage, message) {

    self.postMessage({
        type: "progress",
        id: currentJobId,
        stage,
        message
    });

}


/* ==========================================
   3. OPENCV INITIALIZATION
   ========================================== */

function waitForOpenCV(moduleConfig, timeoutMs) {

    return new Promise((resolve, reject) => {

        const started = Date.now();

        let finished = false;

        const timer = setInterval(() => {

            if (finished) return;

            if (moduleConfig.__loadError) {

                finish(
                    new Error(moduleConfig.__loadError)
                );

                return;
            }

            const candidate = self.cv;

            if (candidate && candidate.Mat) {

                finish(null, candidate);

                return;
            }

            if (Date.now() - started > timeoutMs) {

                finish(
                    new Error(
                        "OpenCV WASM initialization timed out. Check OpenCV JavaScript and WASM network loading."
                    )
                );

            }

        }, 100);

        function finish(error, api) {

            if (finished) return;

            finished = true;

            clearInterval(timer);

            if (error) {
                reject(error);
            } else {
                resolve(api);
            }

        }

    });

}


async function loadOpenCV() {

    if (cvAPI && cvAPI.Mat) {
        return cvAPI;
    }

    if (cvPromise) {
        return cvPromise;
    }

    cvPromise = (async () => {

        const moduleConfig = {
            locateFile(path) {

                // Resolve separately hosted WASM files
                // relative to the pinned OpenCV release.

                if (/^https?:\/\//i.test(path)) {
                    return path;
                }

                return new URL(
                    path,
                    OPENCV_BASE_URL
                ).href;
            },

            print(message) {
                console.log("[OpenCV]", message);
            },

            printErr(message) {
                console.error("[OpenCV]", message);
            },

            onRuntimeInitialized() {

                console.log(
                    "OpenCV runtime initialized in Worker."
                );

            },

            onAbort(reason) {

                moduleConfig.__loadError =
                    `OpenCV aborted: ${reason}`;
            }
        };

        // Emscripten reads Module from the worker global.
        self.Module = moduleConfig;

        reportProgress(
            "loading",
            "Loading OpenCV image-processing engine..."
        );

        try {

            // Import classic script. This must not be
            // changed to a module Worker.

            importScripts(OPENCV_JS_URL);

        } catch (error) {

            throw new Error(
                `Unable to download OpenCV.js: ${error.message}`
            );

        }

        let candidate = self.cv;

        if (!candidate) {
            throw new Error(
                "OpenCV script loaded but cv was not created."
            );
        }

        /*
         * Handle different OpenCV builds:
         * 1. Factory function.
         * 2. Promise-based factory.
         * 3. Direct cv API object.
         */

        if (typeof candidate === "function" && !candidate.Mat) {

            reportProgress(
                "loading",
                "Initializing OpenCV runtime..."
            );

            const initialized = candidate(moduleConfig);

            if (
                initialized &&
                typeof initialized.then === "function"
            ) {

                candidate = await initialized;

            } else if (
                initialized &&
                initialized.Mat
            ) {

                candidate = initialized;

            }

        }

        if (
            candidate &&
            typeof candidate.then === "function"
        ) {

            candidate = await candidate;

        }

        if (candidate && candidate.Mat) {

            cvAPI = candidate;

            self.cv = candidate;

            return cvAPI;

        }

        // Some builds expose the API only after
        // asynchronous WebAssembly initialization.

        cvAPI = await waitForOpenCV(
            moduleConfig,
            OPENCV_TIMEOUT
        );

        self.cv = cvAPI;

        return cvAPI;

    })();

    try {

        return await cvPromise;

    } catch (error) {

        cvPromise = null;

        cvAPI = null;

        throw error;

    }

}


/* ==========================================
   4. DISTANCE
   ========================================== */

function distance(a, b) {

    return Math.hypot(
        b.x - a.x,
        b.y - a.y
    );

}


/* ==========================================
   5. ORDER FOUR CORNERS
   ========================================== */

function orderCorners(points) {

    const topLeft = points.reduce(
        (a, b) =>
            a.x + a.y < b.x + b.y ? a : b
    );

    const bottomRight = points.reduce(
        (a, b) =>
            a.x + a.y > b.x + b.y ? a : b
    );

    const topRight = points.reduce(
        (a, b) =>
            a.x - a.y > b.x - b.y ? a : b
    );

    const bottomLeft = points.reduce(
        (a, b) =>
            a.x - a.y < b.x - b.y ? a : b
    );

    return [
        topLeft,
        topRight,
        bottomRight,
        bottomLeft
    ];

}


/* ==========================================
   6. POLYGON AREA
   ========================================== */

function polygonArea(points) {

    let area = 0;

    for (let i = 0; i < points.length; i++) {

        const next = (i + 1) % points.length;

        area +=
            points[i].x * points[next].y -
            points[next].x * points[i].y;

    }

    return Math.abs(area / 2);

}


/* ==========================================
   7. RECTANGLE SCORE
   ========================================== */

function rectangleScore(points) {

    let totalError = 0;

    for (let i = 0; i < 4; i++) {

        const previous = points[(i + 3) % 4];
        const current = points[i];
        const next = points[(i + 1) % 4];

        const ax = previous.x - current.x;
        const ay = previous.y - current.y;

        const bx = next.x - current.x;
        const by = next.y - current.y;

        const denominator =
            Math.hypot(ax, ay) *
            Math.hypot(bx, by);

        if (!denominator) return 0;

        const cosine = Math.max(
            -1,
            Math.min(
                1,
                (ax * bx + ay * by) / denominator
            )
        );

        totalError += Math.abs(
            Math.acos(cosine) - Math.PI / 2
        );

    }

    return Math.max(
        0,
        1 - totalError / (Math.PI / 2)
    );

}


/* ==========================================
   8. A4 ASPECT SCORE
   ========================================== */

function aspectRatioScore(points) {

    const width = (
        distance(points[0], points[1]) +
        distance(points[3], points[2])
    ) / 2;

    const height = (
        distance(points[0], points[3]) +
        distance(points[1], points[2])
    ) / 2;

    if (!width || !height) return 0;

    const ratio = Math.min(
        width / height,
        height / width
    );

    const a4Ratio = 210 / 297;

    return Math.exp(
        -Math.abs(Math.log(ratio / a4Ratio)) * 1.4
    );

}


/* ==========================================
   9. CANVAS TO OPENCV MAT
   ========================================== */

function canvasToMat(cv, canvas) {

    const context = canvas.getContext("2d", {
        willReadFrequently: true
    });

    if (!context) {
        throw new Error("Canvas image context unavailable.");
    }

    const imageData = context.getImageData(
        0,
        0,
        canvas.width,
        canvas.height
    );

    const mat = new cv.Mat(
        canvas.height,
        canvas.width,
        cv.CV_8UC4
    );

    mat.data.set(imageData.data);

    return mat;

}


/* ==========================================
   10. DOCUMENT DETECTION
   ========================================== */

function detectDocument(cv, canvas) {

    const source = canvasToMat(cv, canvas);

    const gray = new cv.Mat();
    const blurred = new cv.Mat();
    const edges = new cv.Mat();
    const hierarchy = new cv.Mat();
    const contours = new cv.MatVector();

    const kernel = cv.getStructuringElement(
        cv.MORPH_RECT,
        new cv.Size(5, 5)
    );

    const candidates = [];

    try {

        cv.cvtColor(
            source,
            gray,
            cv.COLOR_RGBA2GRAY
        );

        cv.GaussianBlur(
            gray,
            blurred,
            new cv.Size(5, 5),
            0
        );

        cv.Canny(
            blurred,
            edges,
            50,
            150
        );

        cv.morphologyEx(
            edges,
            edges,
            cv.MORPH_CLOSE,
            kernel
        );

        cv.findContours(
            edges,
            contours,
            hierarchy,
            cv.RETR_LIST,
            cv.CHAIN_APPROX_SIMPLE
        );

        const totalArea =
            canvas.width * canvas.height;

        for (
            let i = 0;
            i < contours.size();
            i++
        ) {

            const contour = contours.get(i);

            try {

                const area = Math.abs(
                    cv.contourArea(contour)
                );

                if (area / totalArea < MIN_DOCUMENT_AREA) {
                    continue;
                }

                const perimeter = cv.arcLength(
                    contour,
                    true
                );

                const approximation = new cv.Mat();

                try {

                    cv.approxPolyDP(
                        contour,
                        approximation,
                        0.02 * perimeter,
                        true
                    );

                    if (
                        approximation.rows !== 4 ||
                        !cv.isContourConvex(approximation)
                    ) {
                        continue;
                    }

                    const rawPoints = [];

                    for (let j = 0; j < 4; j++) {

                        rawPoints.push({
                            x: approximation.data32S[j * 2],
                            y: approximation.data32S[j * 2 + 1]
                        });

                    }

                    const corners = orderCorners(rawPoints);

                    const xMin = Math.min(
                        ...corners.map(p => p.x)
                    );

                    const yMin = Math.min(
                        ...corners.map(p => p.y)
                    );

                    const xMax = Math.max(
                        ...corners.map(p => p.x)
                    );

                    const yMax = Math.max(
                        ...corners.map(p => p.y)
                    );

                    const margin = Math.min(
                        xMin,
                        yMin,
                        canvas.width - xMax,
                        canvas.height - yMax
                    );

                    // Reject a contour that represents
                    // the outer camera image itself.

                    if (margin < 2) continue;

                    const aspect = aspectRatioScore(corners);

                    const angles = rectangleScore(corners);

                    const areaScore = Math.min(
                        1,
                        area / (totalArea * 0.65)
                    );

                    const confidence =
                        areaScore * 0.45 +
                        angles * 0.35 +
                        aspect * 0.20;

                    candidates.push({
                        corners,
                        area,
                        confidence,
                        aspect,
                        angles
                    });

                } finally {

                    approximation.delete();

                }

            } finally {

                contour.delete();

            }

        }

        candidates.sort(
            (a, b) => b.confidence - a.confidence
        );

        const best = candidates[0];

        if (
            !best ||
            best.confidence < MIN_CONFIDENCE
        ) {
            return null;
        }

        const width = (
            distance(best.corners[0], best.corners[1]) +
            distance(best.corners[3], best.corners[2])
        ) / 2;

        const height = (
            distance(best.corners[0], best.corners[3]) +
            distance(best.corners[1], best.corners[2])
        ) / 2;

        return {
            corners: best.corners,
            confidence: best.confidence,
            orientation: width > height
                ? "landscape"
                : "portrait"
        };

    } finally {

        source.delete();
        gray.delete();
        blurred.delete();
        edges.delete();
        hierarchy.delete();
        contours.delete();
        kernel.delete();

    }

}


/* ==========================================
   11. A4 OUTPUT DIMENSIONS
   ========================================== */

function getA4Dimensions(corners, orientation) {

    const width = (
        distance(corners[0], corners[1]) +
        distance(corners[3], corners[2])
    ) / 2;

    const height = (
        distance(corners[0], corners[3]) +
        distance(corners[1], corners[2])
    ) / 2;

    // Preserve the detected long-edge resolution.
    // Fit the other dimension to the exact A4 ratio.

    if (orientation === "landscape") {

        const outputWidth = Math.round(
            Math.max(width, height)
        );

        return {
            width: outputWidth,
            height: Math.round(outputWidth * 210 / 297)
        };

    }

    const outputHeight = Math.round(
        Math.max(width, height)
    );

    return {
        width: Math.round(outputHeight * 210 / 297),
        height: outputHeight
    };

}


/* ==========================================
   12. PERSPECTIVE CORRECTION
   ========================================== */

function correctPerspective(cv, source, detection) {

    const dimensions = getA4Dimensions(
        detection.corners,
        detection.orientation
    );

    const width = dimensions.width;
    const height = dimensions.height;

    if (
        width <= 0 ||
        height <= 0 ||
        width * height > MAX_IMAGE_PIXELS
    ) {
        throw new Error(
            "Document resolution exceeds the safe processing limit."
        );
    }

    const points = detection.corners;

    const sourcePoints = cv.matFromArray(
        4,
        1,
        cv.CV_32FC2,
        [
            points[0].x, points[0].y,
            points[1].x, points[1].y,
            points[2].x, points[2].y,
            points[3].x, points[3].y
        ]
    );

    const destinationPoints = cv.matFromArray(
        4,
        1,
        cv.CV_32FC2,
        [
            0, 0,
            width - 1, 0,
            width - 1, height - 1,
            0, height - 1
        ]
    );

    let transform;
    const output = new cv.Mat();

    try {

        transform = cv.getPerspectiveTransform(
            sourcePoints,
            destinationPoints
        );

        cv.warpPerspective(
            source,
            output,
            transform,
            new cv.Size(width, height),
            cv.INTER_CUBIC,
            cv.BORDER_CONSTANT,
            new cv.Scalar(255, 255, 255, 255)
        );

        return {
            image: output,
            width,
            height,
            orientation: detection.orientation
        };

    } catch (error) {

        output.delete();

        throw error;

    } finally {

        sourcePoints.delete();
        destinationPoints.delete();

        if (transform) {
            transform.delete();
        }

    }

}


/* ==========================================
   13. COLOR PROCESSING
   ========================================== */

function processColor(cv, source) {

    const output = new cv.Mat();

    try {

        cv.convertScaleAbs(
            source,
            output,
            1.03,
            0
        );

        return output;

    } catch (error) {

        output.delete();

        throw error;

    }

}


/* ==========================================
   14. BLACK & WHITE PROCESSING
   ========================================== */

function processBlackAndWhite(cv, source) {

    const gray = new cv.Mat();
    const blurred = new cv.Mat();
    const binary = new cv.Mat();
    const output = new cv.Mat();

    try {

        cv.cvtColor(
            source,
            gray,
            cv.COLOR_RGBA2GRAY
        );

        cv.GaussianBlur(
            gray,
            blurred,
            new cv.Size(3, 3),
            0
        );

        const minimumDimension = Math.min(
            gray.cols,
            gray.rows
        );

        let blockSize = Math.min(
            35,
            minimumDimension
        );

        if (blockSize % 2 === 0) {
            blockSize--;
        }

        blockSize = Math.max(3, blockSize);

        cv.adaptiveThreshold(
            blurred,
            binary,
            255,
            cv.ADAPTIVE_THRESH_GAUSSIAN_C,
            cv.THRESH_BINARY,
            blockSize,
            10
        );

        cv.cvtColor(
            binary,
            output,
            cv.COLOR_GRAY2RGBA
        );

        return output;

    } catch (error) {

        output.delete();

        throw error;

    } finally {

        gray.delete();
        blurred.delete();
        binary.delete();

    }

}


/* ==========================================
   15. PROCESS DOCUMENT IMAGE
   ========================================== */

async function processDocument(blob, mode) {

    let bitmap;
    let cv;

    let detectionCanvas;
    let sourceCanvas;

    let sourceMat;
    let correctedMat;
    let processedMat;

    try {

        reportProgress(
            "loading",
            "Initializing image-processing engine..."
        );

        cv = await loadOpenCV();

        reportProgress(
            "reading",
            "Reading document image..."
        );

        bitmap = await createImageBitmap(blob, {
            imageOrientation: "from-image"
        });

        const originalWidth = bitmap.width;
        const originalHeight = bitmap.height;

        if (
            originalWidth * originalHeight >
            MAX_IMAGE_PIXELS
        ) {
            throw new Error(
                "Image exceeds the maximum supported pixel count."
            );
        }

        // Reduced working image only for detection.
        // Final scan uses original source resolution.

        const detectionScale = Math.min(
            1,
            MAX_DETECTION_SIZE /
            Math.max(originalWidth, originalHeight)
        );

        detectionCanvas = new OffscreenCanvas(
            Math.max(1, Math.round(originalWidth * detectionScale)),
            Math.max(1, Math.round(originalHeight * detectionScale))
        );

        const detectionContext =
            detectionCanvas.getContext("2d");

        detectionContext.drawImage(
            bitmap,
            0,
            0,
            detectionCanvas.width,
            detectionCanvas.height
        );

        reportProgress(
            "detecting",
            "Detecting A4 paper boundaries..."
        );

        const detected = detectDocument(
            cv,
            detectionCanvas
        );

        if (!detected) {

            throw new Error(
                "A4 document not detected. Place the complete paper against a contrasting background."
            );

        }

        // Convert detection coordinates to original dimensions.

        const originalCorners = detected.corners.map(point => ({
            x: point.x / detectionScale,
            y: point.y / detectionScale
        }));

        const detection = {
            corners: originalCorners,
            confidence: detected.confidence,
            orientation: detected.orientation
        };

        reportProgress(
            "cropping",
            "Correcting perspective and cropping A4 paper..."
        );

        sourceCanvas = new OffscreenCanvas(
            originalWidth,
            originalHeight
        );

        const sourceContext =
            sourceCanvas.getContext("2d");

        sourceContext.drawImage(
            bitmap,
            0,
            0,
            originalWidth,
            originalHeight
        );

        sourceMat = canvasToMat(
            cv,
            sourceCanvas
        );

        const correction = correctPerspective(
            cv,
            sourceMat,
            detection
        );

        correctedMat = correction.image;

        reportProgress(
            "processing",
            mode === "bw"
                ? "Enhancing Black & White scan..."
                : "Enhancing Color scan..."
        );

        processedMat = mode === "bw"
            ? processBlackAndWhite(cv, correctedMat)
            : processColor(cv, correctedMat);

        reportProgress(
            "encoding",
            "Creating lossless PNG scan..."
        );

        const outputCanvas = new OffscreenCanvas(
            processedMat.cols,
            processedMat.rows
        );

        const outputContext =
            outputCanvas.getContext("2d");

        const imageData = outputContext.createImageData(
            processedMat.cols,
            processedMat.rows
        );

        imageData.data.set(processedMat.data);

        outputContext.putImageData(
            imageData,
            0,
            0
        );

        const outputBlob =
            await outputCanvas.convertToBlob({
                type: "image/png"
            });

        if (!outputBlob || outputBlob.type !== "image/png") {
            throw new Error("Lossless PNG generation failed.");
        }

        return {
            blob: outputBlob,
            width: processedMat.cols,
            height: processedMat.rows,
            orientation: correction.orientation,
            confidence: detection.confidence,
            corners: detection.corners,
            mode,
            size: outputBlob.size
        };

    } finally {

        if (bitmap) {
            bitmap.close();
        }

        if (sourceMat) {
            sourceMat.delete();
        }

        if (correctedMat) {
            correctedMat.delete();
        }

        if (processedMat) {
            processedMat.delete();
        }

        if (detectionCanvas) {
            detectionCanvas.width = 1;
            detectionCanvas.height = 1;
        }

        if (sourceCanvas) {
            sourceCanvas.width = 1;
            sourceCanvas.height = 1;
        }

    }

}


/* ==========================================
   16. MESSAGE HANDLER
   ========================================== */

self.onmessage = async event => {

    const data = event.data || {};

    const {
        id,
        blob,
        mode
    } = data;

    currentJobId = id;

    try {

        if (!(blob instanceof Blob)) {
            throw new Error("Worker received an invalid image.");
        }

        if (!["color", "bw"].includes(mode)) {
            throw new Error("Unsupported scanning mode.");
        }

        const result = await processDocument(
            blob,
            mode
        );

        self.postMessage({
            type: "success",
            id,
            result
        });

    } catch (error) {

        console.error(
            "Worker scanning failed:",
            error
        );

        self.postMessage({
            type: "error",
            id,
            message: error.message || "Scanning failed."
        });

    } finally {

        currentJobId = null;

    }

};


console.log("Docs Scanner Robust Worker Loaded.");
