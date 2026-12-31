
/* ==========================================
   DOCS SCANNER
   PDF Export Engine
   A4 + Multi-page + Lossless Compression
   ========================================== */

"use strict";

window.PDFExport = (() => {

    const encoder = new TextEncoder();

    const PAGE = {
        A4_WIDTH: 595.276,
        A4_HEIGHT: 841.89
    };

    let exporting = false;


    /* ======================================
       1. BASIC UTILITIES
       ====================================== */

    function ascii(value) {
        return encoder.encode(value);
    }


    function joinBytes(parts) {

        const totalLength = parts.reduce(
            (sum, part) => sum + part.length,
            0
        );

        const output = new Uint8Array(totalLength);

        let offset = 0;

        for (const part of parts) {

            output.set(part, offset);

            offset += part.length;

        }

        return output;
    }


    function formatBytes(bytes) {

        if (!bytes) return "0 Bytes";

        const units = [
            "Bytes",
            "KB",
            "MB",
            "GB"
        ];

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


    /* ======================================
       2. LOAD PROCESSED PAGE
       ====================================== */

    async function createPageCanvas(page) {

        // Prefer an already processed lossless image.
        const sourceBlob =
            page.processedBlob ||
            page.blob;

        if (!(sourceBlob instanceof Blob)) {
            throw new Error(
                `Page ${page.id} has no valid image data.`
            );
        }

        // If already processed, decode directly.
        if (page.processedBlob) {

            return await imageBlobToCanvas(
                page.processedBlob
            );

        }

        // Otherwise run the real A4 detection pipeline.
        if (
            !window.DocumentDetection ||
            !window.ImageProcessing
        ) {
            throw new Error(
                "Document processing engines are unavailable."
            );
        }

        updateStatus(
            "Detecting and processing page " + page.id
        );

        const detection =
            await window.DocumentDetection.detectA4(
                sourceBlob
            );

        if (!detection.detected) {

            throw new Error(
                `Page ${page.id}: ${detection.message}`
            );

        }

        const result =
            await window.ImageProcessing.processDocument(
                sourceBlob,
                detection,
                page.mode || "color"
            );

        // Retain the processed image only in RAM.
        page.processedBlob = result.blob;
        page.processedWidth = result.width;
        page.processedHeight = result.height;
        page.detection = detection;

        return result.previewCanvas;
    }


    /* ======================================
       3. IMAGE BLOB TO CANVAS
       ====================================== */

    async function imageBlobToCanvas(blob) {

        const bitmap = await createImageBitmap(blob);

        try {

            const canvas = document.createElement("canvas");

            canvas.width = bitmap.width;
            canvas.height = bitmap.height;

            const context = canvas.getContext("2d", {
                willReadFrequently: true
            });

            context.drawImage(bitmap, 0, 0);

            return canvas;

        } finally {

            bitmap.close();

        }
    }


    /* ======================================
       4. APPLY ANNOTATIONS
       ====================================== */

    function applyAnnotations(canvas, pageId) {

        if (!window.AnnotationEngine) {
            return canvas;
        }

        const actions =
            window.AnnotationEngine.getActions(pageId);

        if (!actions || actions.length === 0) {
            return canvas;
        }

        const context = canvas.getContext("2d");

        for (const action of actions) {

            context.save();

            if (action.type === "text") {

                const fontSize = Math.max(
                    18,
                    canvas.width * 0.025
                );

                context.font =
                    `600 ${fontSize}px Arial, sans-serif`;

                context.fillStyle = action.color || "#202020";

                context.textBaseline = "top";

                context.fillText(
                    action.text,
                    action.x,
                    action.y
                );

            } else {

                const points = action.points;

                if (!points || points.length === 0) {
                    context.restore();
                    continue;
                }

                context.lineCap = "round";
                context.lineJoin = "round";

                if (action.type === "highlight") {

                    context.strokeStyle =
                        "rgba(255, 220, 35, 0.35)";

                    context.lineWidth = Math.max(
                        8,
                        canvas.width * 0.025
                    );

                } else {

                    context.strokeStyle =
                        action.color || "#e53935";

                    context.lineWidth = Math.max(
                        2,
                        canvas.width * 0.003
                    );

                }

                context.beginPath();

                context.moveTo(
                    points[0].x,
                    points[0].y
                );

                if (points.length === 1) {

                    context.lineTo(
                        points[0].x + 0.1,
                        points[0].y + 0.1
                    );

                } else {

                    for (
                        let i = 1;
                        i < points.length;
                        i++
                    ) {

                        context.lineTo(
                            points[i].x,
                            points[i].y
                        );

                    }

                }

                context.stroke();

            }

            context.restore();

        }

        return canvas;
    }


    /* ======================================
       5. EXTRACT IMAGE PIXELS
       ====================================== */

    function extractPixels(canvas) {

        const context = canvas.getContext("2d", {
            willReadFrequently: true
        });

        const imageData = context.getImageData(
            0,
            0,
            canvas.width,
            canvas.height
        );

        return {
            data: imageData.data,
            width: canvas.width,
            height: canvas.height
        };
    }


    /* ======================================
       6. DETECT IMAGE COLOR TYPE
       ====================================== */

    function detectPixelFormat(data) {

        let grayscale = true;
        let binary = true;

        for (let i = 0; i < data.length; i += 4) {

            let r = data[i];
            let g = data[i + 1];
            let b = data[i + 2];

            const alpha = data[i + 3] / 255;

            // Composite transparency over white,
            // preserving the image's visible appearance.

            if (alpha < 1) {

                r = Math.round(r * alpha + 255 * (1 - alpha));
                g = Math.round(g * alpha + 255 * (1 - alpha));
                b = Math.round(b * alpha + 255 * (1 - alpha));

            }

            if (r !== g || g !== b) {
                grayscale = false;
                binary = false;
            } else if (r !== 0 && r !== 255) {
                binary = false;
            }

            if (!grayscale) break;

        }

        if (grayscale && binary) return "bitmap";

        if (grayscale) return "grayscale";

        return "rgb";
    }


    /* ======================================
       7. CONVERT IMAGE TO RGB
       ====================================== */

    function toRGB(data) {

        const pixels = new Uint8Array(
            (data.length / 4) * 3
        );

        let offset = 0;

        for (let i = 0; i < data.length; i += 4) {

            const alpha = data[i + 3] / 255;

            const r = Math.round(
                data[i] * alpha + 255 * (1 - alpha)
            );

            const g = Math.round(
                data[i + 1] * alpha + 255 * (1 - alpha)
            );

            const b = Math.round(
                data[i + 2] * alpha + 255 * (1 - alpha)
            );

            pixels[offset++] = r;
            pixels[offset++] = g;
            pixels[offset++] = b;

        }

        return pixels;
    }


    /* ======================================
       8. CONVERT IMAGE TO GRAYSCALE
       ====================================== */

    function toGrayscale(data) {

        const pixels = new Uint8Array(data.length / 4);

        let offset = 0;

        for (let i = 0; i < data.length; i += 4) {

            const alpha = data[i + 3] / 255;

            const r =
                data[i] * alpha + 255 * (1 - alpha);

            const g =
                data[i + 1] * alpha + 255 * (1 - alpha);

            const b =
                data[i + 2] * alpha + 255 * (1 - alpha);

            // Standard luminance calculation.
            pixels[offset++] = Math.round(
                0.2126 * r +
                0.7152 * g +
                0.0722 * b
            );

        }

        return pixels;
    }


    /* ======================================
       9. PACK 1-BIT BLACK & WHITE IMAGE
       ====================================== */

    function packOneBit(data, width, height) {

        const rowBytes = Math.ceil(width / 8);

        const output = new Uint8Array(
            rowBytes * height
        );

        for (let y = 0; y < height; y++) {

            for (let x = 0; x < width; x++) {

                const sourceIndex =
                    (y * width + x) * 4;

                const value = data[sourceIndex];

                // PDF grayscale: 0 = black, 1 = white.

                const bit = value >= 128 ? 1 : 0;

                const byteIndex =
                    y * rowBytes + Math.floor(x / 8);

                const bitPosition = 7 - (x % 8);

                output[byteIndex] |= (
                    bit << bitPosition
                );

            }

        }

        return output;
    }


    /* ======================================
       10. PAETH PREDICTOR
       ====================================== */

    function paeth(a, b, c) {

        const p = a + b - c;

        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);

        if (pa <= pb && pa <= pc) return a;

        if (pb <= pc) return b;

        return c;
    }


    /* ======================================
       11. LOSSLESS PNG ROW FILTER
       ====================================== */

    function applyPNGFilters(
        input,
        width,
        height,
        channels
    ) {

        const rowBytes = width * channels;

        const output = new Uint8Array(
            height * (rowBytes + 1)
        );

        let previousRow = new Uint8Array(rowBytes);

        for (let y = 0; y < height; y++) {

            const rowStart = y * rowBytes;

            const currentRow = input.subarray(
                rowStart,
                rowStart + rowBytes
            );

            const filtered = [];

            for (let filter = 0; filter <= 4; filter++) {

                const result = new Uint8Array(rowBytes);

                let score = 0;

                for (let x = 0; x < rowBytes; x++) {

                    const value = currentRow[x];

                    const left = x >= channels
                        ? currentRow[x - channels]
                        : 0;

                    const above = previousRow[x];

                    const upperLeft = x >= channels
                        ? previousRow[x - channels]
                        : 0;

                    let predictor = 0;

                    if (filter === 1) {
                        predictor = left;
                    }

                    if (filter === 2) {
                        predictor = above;
                    }

                    if (filter === 3) {
                        predictor = Math.floor(
                            (left + above) / 2
                        );
                    }

                    if (filter === 4) {
                        predictor = paeth(
                            left,
                            above,
                            upperLeft
                        );
                    }

                    const difference = (
                        value - predictor + 256
                    ) & 255;

                    result[x] = difference;

                    const signed = difference < 128
                        ? difference
                        : 256 - difference;

                    score += signed;

                }

                filtered.push({
                    type: filter,
                    data: result,
                    score
                });

            }

            filtered.sort(
                (a, b) => a.score - b.score
            );

            const best = filtered[0];

            const outputStart =
                y * (rowBytes + 1);

            output[outputStart] = best.type;

            output.set(
                best.data,
                outputStart + 1
            );

            previousRow = currentRow;

        }

        return output;
    }


    /* ======================================
       12. DEFLATE COMPRESSION
       ====================================== */

    async function compressDeflate(data) {

        if (!("CompressionStream" in window)) {

            return {
                data,
                compressed: false
            };

        }

        const stream = new Blob([data])
            .stream()
            .pipeThrough(
                new CompressionStream("deflate")
            );

        const compressed = new Uint8Array(
            await new Response(stream).arrayBuffer()
        );

        return {
            data: compressed,
            compressed: true
        };
    }


    /* ======================================
       13. CREATE PDF IMAGE
       ====================================== */

    async function encodeImage(canvas) {

        const {
            data,
            width,
            height
        } = extractPixels(canvas);

        const format = detectPixelFormat(data);

        let pixels;
        let colorSpace;
        let bits;
        let channels;
        let predictor = false;

        if (format === "bitmap") {

            pixels = packOneBit(
                data,
                width,
                height
            );

            colorSpace = "/DeviceGray";
            bits = 1;
            channels = 1;

        } else if (format === "grayscale") {

            pixels = toGrayscale(data);

            colorSpace = "/DeviceGray";
            bits = 8;
            channels = 1;
            predictor = true;

        } else {

            pixels = toRGB(data);

            colorSpace = "/DeviceRGB";
            bits = 8;
            channels = 3;
            predictor = true;

        }

        const filtered = predictor
            ? applyPNGFilters(
                pixels,
                width,
                height,
                channels
            )
            : pixels;

        const result = await compressDeflate(filtered);

        const filterName = result.compressed
            ? "/Filter /FlateDecode"
            : "";

        const decodeParams = (
            result.compressed && predictor
        )
            ? `/DecodeParms << /Predictor 15 /Colors ${channels} /BitsPerComponent 8 /Columns ${width} >>`
            : "";

        const dictionary = [
            "/Type /XObject",
            "/Subtype /Image",
            `/Width ${width}`,
            `/Height ${height}`,
            `/ColorSpace ${colorSpace}`,
            `/BitsPerComponent ${bits}`,
            filterName,
            decodeParams
        ].filter(Boolean).join(" ");

        return {
            width,
            height,
            data: result.data,
            dictionary
        };
    }


    /* ======================================
       14. CREATE PDF STREAM OBJECT
       ====================================== */

    function createStreamObject(dictionary, stream) {

        return joinBytes([

            ascii(
                `<< ${dictionary} /Length ${stream.length} >>\nstream\n`
            ),

            stream,

            ascii("\nendstream\nendobj\n")

        ]);
    }


    /* ======================================
       15. PAGE LAYOUT
       ====================================== */

    function createPageContent(width, height) {

        const landscape = width > height;

        const pageWidth = landscape
            ? PAGE.A4_HEIGHT
            : PAGE.A4_WIDTH;

        const pageHeight = landscape
            ? PAGE.A4_WIDTH
            : PAGE.A4_HEIGHT;

        const scale = Math.min(
            pageWidth / width,
            pageHeight / height
        );

        const drawWidth = width * scale;
        const drawHeight = height * scale;

        const x = (pageWidth - drawWidth) / 2;
        const y = (pageHeight - drawHeight) / 2;

        const content = [
            "q",
            `${drawWidth.toFixed(4)} 0 0 ${drawHeight.toFixed(4)} ${x.toFixed(4)} ${y.toFixed(4)} cm`,
            "/Im0 Do",
            "Q"
        ].join("\n");

        return {
            width: pageWidth,
            height: pageHeight,
            content
        };
    }


    /* ======================================
       16. BUILD COMPLETE PDF
       ====================================== */

    async function buildPDF(pages) {

        if (!pages.length) {
            throw new Error("No scanned pages available.");
        }

        const objects = [];

        const kids = [];

        // Object 1: Catalog.

        objects[1] = ascii(
            "<< /Type /Catalog /Pages 2 0 R >>\nendobj\n"
        );

        // Object 2 will be the Pages tree.

        const header = new Uint8Array([
            37, 80, 68, 70, 45, 49, 46, 55, 10,
            37, 226, 227, 207, 211, 10
        ]);

        for (let i = 0; i < pages.length; i++) {

            updateStatus(
                `Preparing PDF page ${i + 1} of ${pages.length}`
            );

            const page = pages[i];

            let canvas = await createPageCanvas(page);

            // Include all annotations in final PDF.
            canvas = applyAnnotations(
                canvas,
                page.id
            );

            const image = await encodeImage(canvas);

            const ids = {
                image: 3 + i * 3,
                content: 4 + i * 3,
                page: 5 + i * 3
            };

            const layout = createPageContent(
                image.width,
                image.height
            );

            // Image object.
            objects[ids.image] = createStreamObject(
                image.dictionary,
                image.data
            );

            // Content stream object.
            const contentStream = ascii(layout.content);

            objects[ids.content] = createStreamObject(
                "",
                contentStream
            );

            // Page object.
            objects[ids.page] = ascii(
                [
                    "<<",
                    "/Type /Page",
                    "/Parent 2 0 R",
                    `/MediaBox [0 0 ${layout.width.toFixed(4)} ${layout.height.toFixed(4)}]`,
                    `/Resources << /XObject << /Im0 ${ids.image} 0 R >> >>`,
                    `/Contents ${ids.content} 0 R`,
                    ">>",
                    "endobj\n"
                ].join("\n")
            );

            kids.push(`${ids.page} 0 R`);

            // Help release temporary canvas memory.
            canvas.width = 1;
            canvas.height = 1;
        }

        // Pages tree.
        objects[2] = ascii(
            `<< /Type /Pages /Kids [ ${kids.join(" ")} ] /Count ${pages.length} >>\nendobj\n`
        );

        // Assemble PDF and calculate object positions.
        const chunks = [header];

        let offset = header.length;

        const offsets = new Array(objects.length).fill(0);

        for (let id = 1; id < objects.length; id++) {

            if (!objects[id]) {
                throw new Error(`PDF object ${id} is missing.`);
            }

            offsets[id] = offset;

            chunks.push(
                ascii(`${id} 0 obj\n`)
            );

            offset += chunks[chunks.length - 1].length;

            chunks.push(objects[id]);

            offset += objects[id].length;
        }

        const xrefOffset = offset;

        let xref =
            `xref\n0 ${objects.length}\n` +
            "0000000000 65535 f \n";

        for (let id = 1; id < objects.length; id++) {

            xref += (
                String(offsets[id]).padStart(10, "0") +
                " 00000 n \n"
            );

        }

        chunks.push(ascii(xref));

        chunks.push(
            ascii(
                [
                    "trailer",
                    `<< /Size ${objects.length} /Root 1 0 R >>`,
                    "startxref",
                    String(xrefOffset),
                    "%%EOF"
                ].join("\n")
            )
        );

        return new Blob(chunks, {
            type: "application/pdf"
        });
    }


    /* ======================================
       17. STATUS DISPLAY
       ====================================== */

    function updateStatus(message) {

        const status = window.DocsScanner?.elements?.scanStatus;

        if (status) {

            status.textContent = message;

        }

    }


    /* ======================================
       18. DOWNLOAD PDF
       ====================================== */

    function downloadPDF(blob) {

        const url = URL.createObjectURL(blob);

        const link = document.createElement("a");

        link.href = url;
        link.download = "docs-scanner.pdf";

        document.body.appendChild(link);

        link.click();

        link.remove();

        setTimeout(() => {
            URL.revokeObjectURL(url);
        }, 5000);
    }


    /* ======================================
       19. EXPORT WORKFLOW
       ====================================== */

    async function exportPDF() {

        if (exporting) return;

        const appState = window.DocsScanner?.state;

        if (!appState?.pages?.length) {

            window.DocsScanner?.showToast(
                "Please scan at least one page first."
            );

            return;

        }

        exporting = true;

        const button =
            window.DocsScanner.elements.exportPdfBtn;

        const originalLabel = button.textContent;

        button.disabled = true;
        button.textContent = "Generating PDF...";

        try {

            updateStatus("Starting PDF export");

            const pdfBlob = await buildPDF(
                appState.pages
            );

            const fileSize = formatBytes(pdfBlob.size);

            // Display the actual generated file size.
            const sizeDisplay =
                window.DocsScanner.elements.pdfFileSize;

            sizeDisplay.textContent = fileSize;

            // Download the actual generated PDF.
            downloadPDF(pdfBlob);

            updateStatus("PDF Export Complete");

            window.DocsScanner.showToast(
                `PDF downloaded successfully: ${fileSize}`
            );

            return {
                success: true,
                blob: pdfBlob,
                size: pdfBlob.size,
                formattedSize: fileSize
            };

        } catch (error) {

            console.error("PDF export error:", error);

            updateStatus("PDF Export Failed");

            window.DocsScanner.showToast(
                error.message || "PDF generation failed."
            );

            return {
                success: false,
                error: error.message
            };

        } finally {

            exporting = false;

            button.textContent = originalLabel;

            button.disabled =
                !appState.pages.length;

        }
    }


    /* ======================================
       20. INITIALIZE EXPORT BUTTON
       ====================================== */

    function initialize() {

        const button =
            window.DocsScanner?.elements?.exportPdfBtn;

        if (!button) {
            console.error("PDF export button not found.");
            return;
        }

        button.disabled =
            !window.DocsScanner.state.pages.length;

        button.addEventListener(
            "click",
            exportPDF
        );

        // Watch page count changes from the main scanner.
        const pageCount =
            window.DocsScanner.elements.pageCount;

        if (pageCount) {

            const observer = new MutationObserver(() => {

                button.disabled =
                    !window.DocsScanner.state.pages.length;

            });

            observer.observe(pageCount, {
                childList: true,
                characterData: true,
                subtree: true
            });

        }

        console.log("PDF Export Engine initialized.");
    }


    /* ======================================
       21. PUBLIC API
       ====================================== */

    return {

        exportPDF,

        buildPDF,

        downloadPDF,

        formatBytes,

        encodeImage,

        applyAnnotations,

        initialize

    };

})();


// Initialize after the main application is available.
window.PDFExport.initialize();

console.log("PDF Export Engine loaded.");
