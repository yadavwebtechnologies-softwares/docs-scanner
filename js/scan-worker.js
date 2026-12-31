
/* ==========================================
   DOCS SCANNER
   Background Scanning Worker
   Keeps Main UI Thread Responsive
   ========================================== */

"use strict";

const OPENCV_URL =
    "https://docs.opencv.org/4.x/opencv.js";

let cvPromise = null;


/* ---------- 1. LOAD OPENCV IN WORKER ---------- */

function loadOpenCV() {

    if (self.cv && self.cv.Mat) {
        return Promise.resolve(self.cv);
    }

    if (cvPromise) return cvPromise;

    cvPromise = new Promise((resolve, reject) => {

        let timer;
        let timeout;

        const previousModule = self.Module || {};

        function finish(error) {

            clearInterval(timer);
            clearTimeout(timeout);

            if (error) {
                reject(error);
            } else {
                resolve(self.cv);
            }
        }

        self.Module = {
            ...previousModule,

            onRuntimeInitialized() {

                if (
                    typeof previousModule.onRuntimeInitialized === "function"
                ) {
                    previousModule.onRuntimeInitialized();
                }

                if (self.cv && self.cv.Mat) {
                    finish();
                }
            }
        };

        try {

            importScripts(OPENCV_URL);

        } catch (error) {

            finish(
                new Error("Unable to load OpenCV in scanning worker.")
            );

            return;
        }

        timer = setInterval(() => {

            if (self.cv && self.cv.Mat) {
                finish();
            }

        }, 100);

        timeout = setTimeout(() => {

            finish(
                new Error("OpenCV worker initialization timed out.")
            );

        }, 45000);

    });

    return cvPromise;
}


/* ---------- 2. CORNER UTILITIES ---------- */

function distance(a, b) {

    return Math.hypot(
        b.x - a.x,
        b.y - a.y
    );

}


function orderCorners(points) {

    return [
        points.reduce((a, b) =>
            a.x + a.y < b.x + b.y ? a : b
        ),

        points.reduce((a, b) =>
            a.x - a.y > b.x - b.y ? a : b
        ),

        points.reduce((a, b) =>
            a.x + a.y > b.x + b.y ? a : b
        ),

        points.reduce((a, b) =>
            a.x - a.y < b.x - b.y ? a : b
        )
    ];
}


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


function rectangleScore(points) {

    let error = 0;

    for (let i = 0; i < 4; i++) {

        const previous = points[(i + 3) % 4];
        const current = points[i];
        const next = points[(i + 1) % 4];

        const ax = previous.x - current.x;
        const ay = previous.y - current.y;

        const bx = next.x - current.x;
        const by = next.y - current.y;

        const denominator =
            Math.hypot(ax, ay) * Math.hypot(bx, by);

        if (!denominator) return 0;

        const cosine = Math.max(
            -1,
            Math.min(
                1,
                (ax * bx + ay * by) / denominator
            )
        );

        error += Math.abs(
            Math.acos(cosine) - Math.PI / 2
        );

    }

    return Math.max(
        0,
        1 - error / Math.PI
    );
}


/* ---------- 3. DOCUMENT DETECTION ---------- */

function detectDocument(cv, canvas) {

    const source = cv.imread(canvas);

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

        for (let i = 0; i < contours.size(); i++) {

            const contour = contours.get(i);

            try {

                const perimeter =
                    cv.arcLength(contour, true);

                const approximation = new cv.Mat();

                try {

                    cv.approxPolyDP(
                        contour,
                        approximation,
                        perimeter * 0.02,
                        true
                    );

                    if (
                        approximation.rows !== 4 ||
                        !cv.isContourConvex(approximation)
                    ) {
                        continue;
                    }

                    const points = [];

                    for (let j = 0; j < 4; j++) {

                        points.push({
                            x: approximation.data32S[j * 2],
                            y: approximation.data32S[j * 2 + 1]
                        });

                    }

                    const corners = orderCorners(points);

                    const area = polygonArea(corners);

                    const areaRatio = area / totalArea;

                    if (areaRatio < 0.12) continue;

                    const width = (
                        distance(corners[0], corners[1]) +
                        distance(corners[3], corners[2])
                    ) / 2;

                    const height = (
                        distance(corners[0], corners[3]) +
                        distance(corners[1], corners[2])
                    ) / 2;

                    if (!width || !height) continue;

                    const ratio = Math.min(
                        width / height,
                        height / width
                    );

                    const aspectScore = Math.exp(
                        -Math.abs(Math.log(ratio / (210 / 297)))
                    );

                    const angle = rectangleScore(corners);

                    const areaScore = Math.min(
                        1,
                        areaRatio / 0.65
                    );

                    const confidence =
                        areaScore * 0.45 +
                        angle * 0.35 +
                        aspectScore * 0.20;

                    candidates.push({
                        corners,
                        area,
                        confidence,
                        width,
                        height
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

        if (!best || best.confidence < 0.45) {
            return null;
        }

        return {
            ...best,
            orientation: best.width > best.height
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


/* ---------- 4. PERSPECTIVE CORRECTION ---------- */

function correctPerspective(cv, source, detection) {

    const points = detection.corners;

    let width = Math.round(Math.max(
        distance(points[0], points[1]),
        distance(points[3], points[2])
    ));

    let height = Math.round(Math.max(
        distance(points[0], points[3]),
        distance(points[1], points[2])
    ));

    if (width <= 0 || height <= 0) {
        throw new Error("Invalid document dimensions.");
    }

    const orientation = width > height
        ? "landscape"
        : "portrait";

    // Protect the browser from extreme allocations.
    // Never silently reduce image resolution.
    if (Math.max(width, height) > 12000 ||
        width * height > 80_000_000) {
        throw new Error(
            "Image is too large to process safely. Please use a lower-resolution capture."
        );
    }

    const sourcePoints = cv.matFromArray(
        4, 1, cv.CV_32FC2,
        [
            points[0].x, points[0].y,
            points[1].x, points[1].y,
            points[2].x, points[2].y,
            points[3].x, points[3].y
        ]
    );

    const destinationPoints = cv.matFromArray(
        4, 1, cv.CV_32FC2,
        [
            0, 0,
            width - 1, 0,
            width - 1, height - 1,
            0, height - 1
        ]
    );

    const transform = cv.getPerspectiveTransform(
        sourcePoints,
        destinationPoints
    );

    const output = new cv.Mat();

    try {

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
            orientation
        };

    } catch (error) {

        output.delete();
        throw error;

    } finally {

        sourcePoints.delete();
        destinationPoints.delete();
        transform.delete();

    }
}


/* ---------- 5. IMAGE PROCESSING ---------- */

function processImage(cv, source, mode) {

    if (mode === "color") {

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

    if (mode === "bw") {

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

            let blockSize = Math.min(
                35,
                Math.min(gray.cols, gray.rows)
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

    throw new Error("Unsupported scan mode.");
}


/* ---------- 6. PROCESS DOCUMENT ---------- */

async function scanDocument(blob, mode) {

    if (!(blob instanceof Blob)) {
        throw new Error("Invalid image received by worker.");
    }

    const cv = await loadOpenCV();

    let bitmap;
    let detectionCanvas;
    let sourceCanvas;

    let detectionResult;
    let sourceMat;
    let corrected;
    let processed;

    try {

        bitmap = await createImageBitmap(blob, {
            imageOrientation: "from-image"
        });

        const originalWidth = bitmap.width;
        const originalHeight = bitmap.height;

        // Small image only for detection.
        // Final processing retains source resolution.

        const scale = Math.min(
            1,
            1400 / Math.max(originalWidth, originalHeight)
        );

        detectionCanvas = new OffscreenCanvas(
            Math.max(1, Math.round(originalWidth * scale)),
            Math.max(1, Math.round(originalHeight * scale))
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

        postMessage({
            type: "progress",
            stage: "detecting",
            message: "Detecting document boundaries..."
        });

        detectionResult = detectDocument(
            cv,
            detectionCanvas
        );

        if (!detectionResult) {
            throw new Error(
                "A4 paper not detected. Place the complete paper on a contrasting background and try again."
            );
        }

        // Restore corner coordinates to original resolution.

        detectionResult.corners =
            detectionResult.corners.map(point => ({
                x: point.x / scale,
                y: point.y / scale
            }));

        // Full resolution source for final scanning.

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

        postMessage({
            type: "progress",
            stage: "cropping",
            message: "Correcting perspective..."
        });

        sourceMat = cv.imread(sourceCanvas);

        const result = correctPerspective(
            cv,
            sourceMat,
            detectionResult
        );

        corrected = result.image;

        postMessage({
            type: "progress",
            stage: "processing",
            message: "Enhancing scanned document..."
        });

        processed = processImage(
            cv,
            corrected,
            mode
        );

        const outputCanvas = new OffscreenCanvas(
            processed.cols,
            processed.rows
        );

        const outputContext =
            outputCanvas.getContext("2d");

        const imageData = outputContext.createImageData(
            processed.cols,
            processed.rows
        );

        imageData.data.set(
            new Uint8ClampedArray(processed.data)
        );

        outputContext.putImageData(
            imageData,
            0,
            0
        );

        postMessage({
            type: "progress",
            stage: "encoding",
            message: "Preparing lossless image..."
        });

        const outputBlob = await outputCanvas.convertToBlob({
            type: "image/png"
        });

        return {
            blob: outputBlob,
            width: processed.cols,
            height: processed.rows,
            orientation: result.orientation,
            confidence: detectionResult.confidence,
            corners: detectionResult.corners,
            mode,
            size: outputBlob.size
        };

    } finally {

        if (bitmap) {
            bitmap.close();
        }

        if (sourceMat) sourceMat.delete();

        if (corrected) corrected.delete();

        if (processed) processed.delete();

        // Release large worker canvases.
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


/* ---------- 7. WORKER MESSAGE HANDLER ---------- */

self.onmessage = async event => {

    const {
        id,
        blob,
        mode
    } = event.data || {};

    try {

        const result = await scanDocument(
            blob,
            mode
        );

        self.postMessage({
            type: "success",
            id,
            result
        });

    } catch (error) {

        self.postMessage({
            type: "error",
            id,
            message: error.message || "Scanning failed."
        });

    }

};


console.log("Docs Scanner Worker Ready.");
