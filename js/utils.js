
/* ==========================================
   DOCS SCANNER
   Shared Utility Functions
   ========================================== */

"use strict";

window.ScannerUtils = (() => {

    /* ---------- 1. FORMAT FILE SIZE ---------- */

    function formatBytes(bytes) {

        if (!Number.isFinite(bytes) || bytes <= 0) {
            return "0 Bytes";
        }

        const units = ["Bytes", "KB", "MB", "GB"];

        const index = Math.min(
            Math.floor(Math.log(bytes) / Math.log(1024)),
            units.length - 1
        );

        return (
            (bytes / Math.pow(1024, index)).toFixed(2) +
            " " +
            units[index]
        );
    }


    /* ---------- 2. CLAMP VALUE ---------- */

    function clamp(value, min, max) {
        return Math.min(max, Math.max(min, value));
    }


    /* ---------- 3. CREATE CANVAS ---------- */

    function createCanvas(width, height) {

        if (
            !Number.isInteger(width) ||
            !Number.isInteger(height) ||
            width <= 0 ||
            height <= 0
        ) {
            throw new Error("Invalid canvas dimensions.");
        }

        const canvas = document.createElement("canvas");

        canvas.width = width;
        canvas.height = height;

        return canvas;
    }


    /* ---------- 4. LOAD IMAGE FROM BLOB ---------- */

    async function blobToImage(blob) {

        if (!(blob instanceof Blob)) {
            throw new Error("A valid image Blob is required.");
        }

        if (!blob.type.startsWith("image/")) {
            throw new Error("Unsupported image format.");
        }

        if (typeof createImageBitmap === "function") {
            return createImageBitmap(blob, {
                imageOrientation: "from-image"
            });
        }

        const url = URL.createObjectURL(blob);

        try {

            const image = new Image();

            image.src = url;

            if (typeof image.decode === "function") {
                await image.decode();
            } else {
                await new Promise((resolve, reject) => {
                    image.onload = resolve;
                    image.onerror = reject;
                });
            }

            return image;

        } finally {
            URL.revokeObjectURL(url);
        }
    }


    /* ---------- 5. IMAGE TO CANVAS ---------- */

    async function imageToCanvas(blob) {

        const image = await blobToImage(blob);

        try {

            const width =
                image.naturalWidth || image.width;

            const height =
                image.naturalHeight || image.height;

            const canvas = createCanvas(width, height);

            const context = canvas.getContext("2d", {
                willReadFrequently: true
            });

            if (!context) {
                throw new Error("Canvas context unavailable.");
            }

            context.drawImage(image, 0, 0);

            return canvas;

        } finally {

            if (typeof image.close === "function") {
                image.close();
            }

        }
    }


    /* ---------- 6. CANVAS TO BLOB ---------- */

    function canvasToBlob(
        canvas,
        type = "image/png"
    ) {

        return new Promise((resolve, reject) => {

            if (!(canvas instanceof HTMLCanvasElement)) {
                reject(new Error("Invalid canvas."));
                return;
            }

            canvas.toBlob(blob => {

                if (!blob) {
                    reject(new Error("Image encoding failed."));
                    return;
                }

                resolve(blob);

            }, type);

        });
    }


    /* ---------- 7. GET IMAGE DIMENSIONS ---------- */

    async function getImageDimensions(blob) {

        const image = await blobToImage(blob);

        try {

            return {
                width: image.naturalWidth || image.width,
                height: image.naturalHeight || image.height
            };

        } finally {

            if (typeof image.close === "function") {
                image.close();
            }

        }
    }


    /* ---------- 8. CREATE TEMPORARY URL ---------- */

    function createObjectURL(blob) {

        if (!(blob instanceof Blob)) {
            throw new Error("Invalid file.");
        }

        return URL.createObjectURL(blob);
    }


    /* ---------- 9. RELEASE TEMPORARY URL ---------- */

    function revokeObjectURL(url) {

        if (
            typeof url === "string" &&
            url.startsWith("blob:")
        ) {
            URL.revokeObjectURL(url);
        }
    }


    /* ---------- 10. RELEASE CANVAS MEMORY ---------- */

    function releaseCanvas(canvas) {

        if (!(canvas instanceof HTMLCanvasElement)) {
            return;
        }

        canvas.width = 1;
        canvas.height = 1;
    }


    /* ---------- 11. RELEASE IMAGE BITMAP ---------- */

    function releaseBitmap(bitmap) {

        if (bitmap && typeof bitmap.close === "function") {
            bitmap.close();
        }
    }


    /* ---------- 12. NEXT FRAME ---------- */

    function nextFrame() {

        return new Promise(resolve => {
            requestAnimationFrame(resolve);
        });
    }


    /* ---------- 13. CHECK IMAGE FILE ---------- */

    function isValidImage(file) {

        return (
            file instanceof File &&
            file.type.startsWith("image/") &&
            file.size > 0
        );
    }


    /* ---------- 14. PUBLIC API ---------- */

    return {

        formatBytes,
        clamp,
        createCanvas,
        blobToImage,
        imageToCanvas,
        canvasToBlob,
        getImageDimensions,
        createObjectURL,
        revokeObjectURL,
        releaseCanvas,
        releaseBitmap,
        nextFrame,
        isValidImage

    };

})();

console.log("Scanner Utilities loaded.");
