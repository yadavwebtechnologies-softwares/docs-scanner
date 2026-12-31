
/* ==========================================
   DOCS SCANNER
   Image Processing Engine
   Color + Black & White + A4 Correction
   ========================================== */

"use strict";

window.ImageProcessing = (() => {

    const A4 = {
        portrait: {
            width: 210,
            height: 297
        },
        landscape: {
            width: 297,
            height: 210
        }
    };

    const DEFAULTS = {
        colorContrast: 1.03,
        colorBrightness: 0,
        bwBlockSize: 35,
        bwThresholdConstant: 10,
        outputFormat: "image/png"
    };


    /* ======================================
       1. LOAD SOURCE IMAGE
       ====================================== */

    async function loadSource(source) {

        let blob = source;

        if (source && source.blob instanceof Blob) {
            blob = source.blob;
        }

        if (!(blob instanceof Blob)) {
            throw new Error("Invalid image source.");
        }

        if (!blob.type.startsWith("image/")) {
            throw new Error("Source must be an image.");
        }

        if (typeof createImageBitmap === "function") {

            return await createImageBitmap(blob, {
                imageOrientation: "from-image"
            });

        }

        const url = URL.createObjectURL(blob);

        try {

            return await new Promise((resolve, reject) => {

                const image = new Image();

                image.onload = () => resolve(image);

                image.onerror = () => {
                    reject(new Error("Unable to load source image."));
                };

                image.src = url;

            });

        } finally {
            URL.revokeObjectURL(url);
        }
    }


    /* ======================================
       2. CREATE SOURCE CANVAS
       ====================================== */

    function createSourceCanvas(image) {

        const canvas = document.createElement("canvas");

        canvas.width =
            image.naturalWidth ||
            image.videoWidth ||
            image.width;

        canvas.height =
            image.naturalHeight ||
            image.videoHeight ||
            image.height;

        const context = canvas.getContext("2d", {
            willReadFrequently: true
        });

        if (!context) {
            throw new Error("Canvas initialization failed.");
        }

        context.drawImage(
            image,
            0,
            0,
            canvas.width,
            canvas.height
        );

        return canvas;
    }


    /* ======================================
       3. A4 OUTPUT DIMENSIONS
       ====================================== */

    function getA4Dimensions(corners, orientation) {

        const distance = (a, b) => Math.hypot(
            b.x - a.x,
            b.y - a.y
        );

        const top = distance(corners[0], corners[1]);
        const bottom = distance(corners[3], corners[2]);

        const left = distance(corners[0], corners[3]);
        const right = distance(corners[1], corners[2]);

        let width = Math.round(Math.max(top, bottom));
        let height = Math.round(Math.max(left, right));

        const ratio = orientation === "landscape"
            ? 297 / 210
            : 210 / 297;

        if (orientation === "landscape") {
            width = Math.max(width, Math.round(height * ratio));
            height = Math.round(width / ratio);
        } else {
            height = Math.max(height, Math.round(width / ratio));
            width = Math.round(height * ratio);
        }

        if (width < 100 || height < 100) {
            throw new Error("Invalid document dimensions.");
        }

        return {
            width,
            height
        };
    }


    /* ======================================
       4. PERSPECTIVE CORRECTION
       ====================================== */

    function correctPerspective(
        cv,
        sourceMat,
        corners,
        orientation
    ) {

        if (!Array.isArray(corners) || corners.length !== 4) {
            throw new Error("Four document corners are required.");
        }

        const dimensions = getA4Dimensions(
            corners,
            orientation
        );

        const width = dimensions.width;
        const height = dimensions.height;

        const sourcePoints = cv.matFromArray(
            4,
            1,
            cv.CV_32FC2,
            [
                corners[0].x, corners[0].y,
                corners[1].x, corners[1].y,
                corners[2].x, corners[2].y,
                corners[3].x, corners[3].y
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

        const transform = new cv.Mat();

        const output = new cv.Mat();

        try {

            const matrix = cv.getPerspectiveTransform(
                sourcePoints,
                destinationPoints
            );

            try {

                cv.warpPerspective(
                    sourceMat,
                    output,
                    matrix,
                    new cv.Size(width, height),
                    cv.INTER_CUBIC,
                    cv.BORDER_CONSTANT,
                    new cv.Scalar(255, 255, 255, 255)
                );

            } finally {
                matrix.delete();
            }

            return {
                image: output,
                width,
                height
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


    /* ======================================
       5. COLOR SCAN PIPELINE
       ====================================== */

    function processColor(cv, sourceMat) {

        const output = new cv.Mat();

        try {

            // Apply very gentle contrast enhancement.
            // Do not use JPEG or other lossy encoding.

            cv.convertScaleAbs(
                sourceMat,
                output,
                DEFAULTS.colorContrast,
                DEFAULTS.colorBrightness
            );

            return output;

        } catch (error) {

            output.delete();
            throw error;

        }
    }


    /* ======================================
       6. BLACK & WHITE SCAN PIPELINE
       ====================================== */

    function processBlackAndWhite(cv, sourceMat) {

        const gray = new cv.Mat();
        const blurred = new cv.Mat();
        const binary = new cv.Mat();
        const output = new cv.Mat();

        try {

            // Convert to grayscale.

            cv.cvtColor(
                sourceMat,
                gray,
                cv.COLOR_RGBA2GRAY
            );

            // Slight noise reduction.

            cv.GaussianBlur(
                gray,
                blurred,
                new cv.Size(3, 3),
                0
            );

            // Adaptive thresholding automatically
            // separates text from paper background.

            const minimumDimension = Math.min(
                gray.cols,
                gray.rows
            );

            let blockSize = Math.min(
                DEFAULTS.bwBlockSize,
                minimumDimension % 2 === 0
                    ? minimumDimension - 1
                    : minimumDimension
            );

            blockSize = Math.max(3, blockSize);

            if (blockSize % 2 === 0) {
                blockSize--;
            }

            cv.adaptiveThreshold(
                blurred,
                binary,
                255,
                cv.ADAPTIVE_THRESH_GAUSSIAN_C,
                cv.THRESH_BINARY,
                blockSize,
                DEFAULTS.bwThresholdConstant
            );

            // Convert grayscale result into RGBA
            // for browser preview and PNG export.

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


    /* ======================================
       7. CANVAS OUTPUT
       ====================================== */

    function createOutputCanvas(cv, processedMat) {

        const canvas = document.createElement("canvas");

        canvas.width = processedMat.cols;
        canvas.height = processedMat.rows;

        if (!canvas.width || !canvas.height) {
            throw new Error("Invalid processed image.");
        }

        cv.imshow(canvas, processedMat);

        return canvas;
    }


    /* ======================================
       8. LOSSLESS PNG ENCODING
       ====================================== */

    function canvasToPNG(canvas) {

        return new Promise((resolve, reject) => {

            canvas.toBlob(blob => {

                if (!blob) {
                    reject(new Error("PNG encoding failed."));
                    return;
                }

                if (blob.type !== "image/png") {
                    reject(new Error("Lossless PNG output unavailable."));
                    return;
                }

                resolve(blob);

            }, DEFAULTS.outputFormat);

        });
    }


    /* ======================================
       9. PROCESS DOCUMENT
       ====================================== */

    async function processDocument(
        source,
        detectionResult,
        mode = "color"
    ) {

        let cv;
        let image;
        let sourceMat;
        let correctedMat;
        let processedMat;

        try {

            if (!window.DocumentDetection) {
                throw new Error(
                    "Document Detection Engine is not loaded."
                );
            }

            if (!detectionResult?.detected) {
                throw new Error(
                    "A valid document boundary was not detected."
                );
            }

            if (!["color", "bw"].includes(mode)) {
                throw new Error("Unsupported scanning mode.");
            }

            // Load OpenCV only when processing is requested.

            cv = await window.DocumentDetection.loadOpenCV();

            // Load full-resolution source.

            image = await loadSource(source);

            const sourceCanvas = createSourceCanvas(image);

            sourceMat = cv.imread(sourceCanvas);

            // Correct the document geometry.

            const correction = correctPerspective(
                cv,
                sourceMat,
                detectionResult.corners,
                detectionResult.orientation
            );

            correctedMat = correction.image;

            // Apply selected scanning mode.

            processedMat = mode === "bw"
                ? processBlackAndWhite(cv, correctedMat)
                : processColor(cv, correctedMat);

            // Create visual preview.

            const previewCanvas = createOutputCanvas(
                cv,
                processedMat
            );

            // Encode final result without lossy compression.

            const blob = await canvasToPNG(previewCanvas);

            return {

                success: true,

                blob,

                previewCanvas,

                width: previewCanvas.width,

                height: previewCanvas.height,

                mode,

                format: "PNG",

                compression: "Lossless",

                size: blob.size,

                message: "Document processed successfully."

            };

        } catch (error) {

            console.error(
                "Image processing error:",
                error
            );

            throw error;

        } finally {

            if (sourceMat) sourceMat.delete();

            if (correctedMat) correctedMat.delete();

            if (processedMat) processedMat.delete();

            if (image && typeof image.close === "function") {
                image.close();
            }

        }
    }


    /* ======================================
       10. PREVIEW DOWNLOAD
       ====================================== */

    function downloadPNG(blob, filename = "scanned-document.png") {

        if (!(blob instanceof Blob)) {
            throw new Error("Invalid PNG file.");
        }

        const url = URL.createObjectURL(blob);

        const link = document.createElement("a");

        link.href = url;
        link.download = filename;

        document.body.appendChild(link);

        link.click();

        link.remove();

        setTimeout(() => {
            URL.revokeObjectURL(url);
        }, 1000);
    }


    /* ======================================
       11. PUBLIC API
       ====================================== */

    return {

        processDocument,

        processColor,

        processBlackAndWhite,

        correctPerspective,

        getA4Dimensions,

        downloadPNG

    };

})();


console.log("Image Processing Engine loaded.");
