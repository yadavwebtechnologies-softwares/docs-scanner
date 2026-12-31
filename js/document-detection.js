
/* ==========================================
   DOCS SCANNER
   Automatic Document Detection Engine
   OpenCV.js + Vanilla JavaScript
   ========================================== */

"use strict";

window.DocumentDetection = (() => {

    const OPENCV_URL =
        "https://docs.opencv.org/4.x/opencv.js";

    let cvPromise = null;

    const CONFIG = {
        maxDetectionSize: 1600,
        minDocumentArea: 0.12,
        minConfidence: 0.45,
        cannyThreshold1: 50,
        cannyThreshold2: 150,
        blurKernel: 5,
        morphologySize: 5
    };


    /* ---------- 1. LOAD OPENCV ---------- */

    function loadOpenCV() {

        if (window.cv && window.cv.Mat) {
            return Promise.resolve(window.cv);
        }

        if (cvPromise) return cvPromise;

        cvPromise = new Promise((resolve, reject) => {

            let finished = false;

            const finish = (error) => {

                if (finished) return;

                finished = true;
                clearInterval(checkTimer);
                clearTimeout(timeout);

                if (error) {
                    reject(error);
                } else {
                    resolve(window.cv);
                }
            };

            const checkReady = () => {

                if (window.cv && window.cv.Mat) {
                    finish();
                }
            };

            const previousModule = window.Module || {};

            window.Module = {
                ...previousModule,

                onRuntimeInitialized() {

                    if (typeof previousModule.onRuntimeInitialized === "function") {
                        previousModule.onRuntimeInitialized();
                    }

                    checkReady();
                }
            };

            const existingScript = document.querySelector(
                'script[data-opencv="true"]'
            );

            if (!existingScript) {

                const script = document.createElement("script");

                script.src = OPENCV_URL;
                script.async = true;
                script.dataset.opencv = "true";

                script.onerror = () => {
                    finish(new Error("Unable to load OpenCV.js."));
                };

                document.head.appendChild(script);
            }

            const checkTimer = setInterval(checkReady, 200);

            const timeout = setTimeout(() => {
                finish(new Error("OpenCV initialization timed out."));
            }, 30000);

            checkReady();

        });

        return cvPromise;
    }


    /* ---------- 2. LOAD SOURCE IMAGE ---------- */

    async function loadSourceImage(source) {

        if (source instanceof HTMLCanvasElement) {
            return {
                image: source,
                width: source.width,
                height: source.height,
                scale: 1
            };
        }

        if (
            source instanceof HTMLVideoElement
        ) {

            return {
                image: source,
                width: source.videoWidth,
                height: source.videoHeight,
                scale: 1
            };
        }

        let blob = source;

        if (source && source.blob instanceof Blob) {
            blob = source.blob;
        }

        let bitmap;

        if (blob instanceof Blob) {

            if (typeof createImageBitmap === "function") {
                bitmap = await createImageBitmap(blob);
            } else {

                const temporaryUrl = URL.createObjectURL(blob);

                try {

                    bitmap = await new Promise((resolve, reject) => {

                        const image = new Image();

                        image.onload = () => resolve(image);
                        image.onerror = reject;

                        image.src = temporaryUrl;

                    });

                } finally {
                    URL.revokeObjectURL(temporaryUrl);
                }

            }

        } else if (typeof source === "string") {

            bitmap = await new Promise((resolve, reject) => {

                const image = new Image();

                image.onload = () => resolve(image);
                image.onerror = reject;

                image.src = source;

            });

        } else {

            throw new Error("Unsupported image source.");
        }

        const width = bitmap.naturalWidth || bitmap.width;
        const height = bitmap.naturalHeight || bitmap.height;

        if (!width || !height) {
            throw new Error("Invalid image dimensions.");
        }

        const scale = Math.min(
            1,
            CONFIG.maxDetectionSize / Math.max(width, height)
        );

        const canvas = document.createElement("canvas");

        canvas.width = Math.round(width * scale);
        canvas.height = Math.round(height * scale);

        const context = canvas.getContext("2d", {
            willReadFrequently: true
        });

        if (!context) {
            throw new Error("Canvas initialization failed.");
        }

        context.drawImage(
            bitmap,
            0,
            0,
            canvas.width,
            canvas.height
        );

        if (typeof bitmap.close === "function") {
            bitmap.close();
        }

        return {
            image: canvas,
            width,
            height,
            scale
        };
    }


    /* ---------- 3. ORDER FOUR CORNERS ---------- */

    function orderCorners(points) {

        const sorted = points.map(point => ({
            x: point.x,
            y: point.y
        }));

        const sum = p => p.x + p.y;
        const difference = p => p.x - p.y;

        const topLeft = sorted.reduce(
            (a, b) => sum(a) < sum(b) ? a : b
        );

        const bottomRight = sorted.reduce(
            (a, b) => sum(a) > sum(b) ? a : b
        );

        const topRight = sorted.reduce(
            (a, b) => difference(a) > difference(b) ? a : b
        );

        const bottomLeft = sorted.reduce(
            (a, b) => difference(a) < difference(b) ? a : b
        );

        return [
            topLeft,
            topRight,
            bottomRight,
            bottomLeft
        ];
    }


    /* ---------- 4. DISTANCE ---------- */

    function distance(a, b) {

        return Math.hypot(
            b.x - a.x,
            b.y - a.y
        );
    }


    /* ---------- 5. QUADRILATERAL AREA ---------- */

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


    /* ---------- 6. RECTANGLE ANGLE SCORE ---------- */

    function angleScore(points) {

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
                Math.hypot(ax, ay) * Math.hypot(bx, by);

            if (!denominator) return 0;

            const cosine = Math.max(
                -1,
                Math.min(
                    1,
                    (ax * bx + ay * by) / denominator
                )
            );

            const angle = Math.acos(cosine);

            totalError += Math.abs(
                angle - Math.PI / 2
            );
        }

        const averageError = totalError / 4;

        return Math.max(
            0,
            1 - averageError / (Math.PI / 3)
        );
    }


    /* ---------- 7. A4 ASPECT RATIO SCORE ---------- */

    function aspectRatioScore(points) {

        const top = distance(points[0], points[1]);
        const bottom = distance(points[3], points[2]);

        const left = distance(points[0], points[3]);
        const right = distance(points[1], points[2]);

        const width = (top + bottom) / 2;
        const height = (left + right) / 2;

        if (!width || !height) return 0;

        const ratio = width / height;

        const portraitRatio = 210 / 297;
        const landscapeRatio = 297 / 210;

        const portraitError = Math.abs(
            Math.log(ratio / portraitRatio)
        );

        const landscapeError = Math.abs(
            Math.log(ratio / landscapeRatio)
        );

        const error = Math.min(
            portraitError,
            landscapeError
        );

        return Math.exp(-error * 1.4);
    }


    /* ---------- 8. VALIDATE CANDIDATE ---------- */

    function scoreCandidate(points, imageWidth, imageHeight) {

        const ordered = orderCorners(points);

        const area = polygonArea(ordered);

        const areaRatio =
            area / (imageWidth * imageHeight);

        if (areaRatio < CONFIG.minDocumentArea) {
            return null;
        }

        const angle = angleScore(ordered);
        const aspect = aspectRatioScore(ordered);

        // Reject contours that simply represent
        // the complete photograph frame.
        const touchesAllEdges =
            ordered[0].x < imageWidth * 0.01 &&
            ordered[0].y < imageHeight * 0.01 &&
            ordered[1].x > imageWidth * 0.99 &&
            ordered[1].y < imageHeight * 0.01 &&
            ordered[2].x > imageWidth * 0.99 &&
            ordered[2].y > imageHeight * 0.99 &&
            ordered[3].x < imageWidth * 0.01 &&
            ordered[3].y > imageHeight * 0.99;

        if (touchesAllEdges) {
            return null;
        }

        const areaScore = Math.min(
            1,
            areaRatio / 0.65
        );

        const confidence =
            areaScore * 0.45 +
            angle * 0.35 +
            aspect * 0.20;

        return {
            corners: ordered,
            area,
            areaRatio,
            confidence,
            angleScore: angle,
            aspectScore: aspect
        };
    }


    /* ---------- 9. FIND DOCUMENT CONTOURS ---------- */

    function findCandidates(cv, sourceMat) {

        const gray = new cv.Mat();
        const blurred = new cv.Mat();
        const edges = new cv.Mat();
        const hierarchy = new cv.Mat();
        const contours = new cv.MatVector();

        const kernel = cv.getStructuringElement(
            cv.MORPH_RECT,
            new cv.Size(
                CONFIG.morphologySize,
                CONFIG.morphologySize
            )
        );

        const candidates = [];

        try {

            cv.cvtColor(
                sourceMat,
                gray,
                cv.COLOR_RGBA2GRAY
            );

            cv.GaussianBlur(
                gray,
                blurred,
                new cv.Size(
                    CONFIG.blurKernel,
                    CONFIG.blurKernel
                ),
                0
            );

            cv.Canny(
                blurred,
                edges,
                CONFIG.cannyThreshold1,
                CONFIG.cannyThreshold2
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

            const imageArea =
                sourceMat.cols * sourceMat.rows;

            for (
                let i = 0;
                i < contours.size();
                i++
            ) {

                const contour = contours.get(i);

                try {

                    const perimeter =
                        cv.arcLength(contour, true);

                    const approximation = new cv.Mat();

                    try {

                        cv.approxPolyDP(
                            contour,
                            approximation,
                            0.02 * perimeter,
                            true
                        );

                        if (
                            approximation.rows === 4 &&
                            cv.isContourConvex(approximation)
                        ) {

                            const points = [];

                            for (let j = 0; j < 4; j++) {

                                points.push({
                                    x: approximation.data32S[j * 2],
                                    y: approximation.data32S[j * 2 + 1]
                                });
                            }

                            const candidate = scoreCandidate(
                                points,
                                sourceMat.cols,
                                sourceMat.rows
                            );

                            if (candidate) {
                                candidates.push(candidate);
                            }
                        }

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

            return candidates;

        } finally {

            gray.delete();
            blurred.delete();
            edges.delete();
            hierarchy.delete();
            contours.delete();
            kernel.delete();

        }
    }


    /* ---------- 10. A4 DETECTION ---------- */

    async function detectA4(source) {

        let cv;

        try {

            cv = await loadOpenCV();

            const loaded = await loadSourceImage(source);

            const mat = cv.imread(loaded.image);

            let candidates;

            try {

                candidates = findCandidates(cv, mat);

            } finally {
                mat.delete();
            }

            if (!candidates.length) {

                return {
                    detected: false,
                    confidence: 0,
                    corners: [],
                    message:
                        "A clear four-corner document boundary could not be detected."
                };

            }

            const best = candidates[0];

            if (best.confidence < CONFIG.minConfidence) {

                return {
                    detected: false,
                    confidence: best.confidence,
                    corners: [],
                    message:
                        "Document detection confidence is too low. Reposition the document."
                };

            }

            // Convert coordinates from detection
            // resolution back to source resolution.

            const corners = best.corners.map(point => ({
                x: point.x / loaded.scale,
                y: point.y / loaded.scale
            }));

            const topWidth = distance(
                corners[0],
                corners[1]
            );

            const bottomWidth = distance(
                corners[3],
                corners[2]
            );

            const leftHeight = distance(
                corners[0],
                corners[3]
            );

            const rightHeight = distance(
                corners[1],
                corners[2]
            );

            const width =
                (topWidth + bottomWidth) / 2;

            const height =
                (leftHeight + rightHeight) / 2;

            const orientation =
                width > height ? "landscape" : "portrait";

            return {

                detected: true,

                confidence: best.confidence,

                corners,

                orientation,

                aspectRatio: width / height,

                sourceWidth: loaded.width,

                sourceHeight: loaded.height,

                message: "Document boundary detected successfully."

            };

        } catch (error) {

            console.error(
                "Document detection failed:",
                error
            );

            return {
                detected: false,
                confidence: 0,
                corners: [],
                message: error.message
            };

        }
    }


    /* ---------- 11. PUBLIC API ---------- */

    return {

        loadOpenCV,

        detectA4,

        orderCorners,

        polygonArea,

        distance

    };

})();

console.log("Document Detection Engine loaded.");
