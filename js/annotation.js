/* ==========================================
   DOCS SCANNER
   Annotation Engine
   Pen + Highlight + Text + Undo
   ========================================== */

"use strict";

window.AnnotationEngine = (() => {

    const elements = {
        canvas: document.getElementById("annotationCanvas"),
        paper: document.getElementById("paperSheet"),
        image: document.getElementById("scanImage"),

        pen: document.getElementById("penTool"),
        highlight: document.getElementById("highlightTool"),
        text: document.getElementById("textTool"),

        undo: document.getElementById("undoAnnotationBtn"),
        clear: document.getElementById("clearAnnotationBtn")
    };

    const state = {
        tool: "pen",
        color: "#e53935",
        textColor: "#202020",
        actions: new Map(),
        currentPageId: null,
        currentAction: null,
        drawing: false,
        initialized: false
    };

    let ctx = null;


    /* ---------- 1. PAGE IDENTIFICATION ---------- */

    function getPageId() {

        const appState = window.DocsScanner?.state;

        return appState?.activePageId ?? "preview";
    }


    function getCurrentActions() {

        const id = state.currentPageId ?? getPageId();

        if (!state.actions.has(id)) {
            state.actions.set(id, []);
        }

        return state.actions.get(id);
    }


    /* ---------- 2. CANVAS INITIALIZATION ---------- */

    function initializeCanvas() {

        const canvas = elements.canvas;
        const image = elements.image;

        if (!canvas || !image) return false;

        if (
            !image.complete ||
            !image.naturalWidth ||
            image.naturalWidth === 0
        ) {
            canvas.hidden = true;
            return false;
        }

        // Use the processed image's actual pixel dimensions.
        // This preserves annotation positioning at full resolution.

        if (
            canvas.width !== image.naturalWidth ||
            canvas.height !== image.naturalHeight
        ) {
            canvas.width = image.naturalWidth;
            canvas.height = image.naturalHeight;
        }

        ctx = canvas.getContext("2d", {
            alpha: true
        });

        if (!ctx) {
            console.error("Annotation canvas unavailable.");
            return false;
        }

        canvas.hidden = false;

        return true;
    }


    /* ---------- 3. PAGE SWITCHING ---------- */

    function activateCurrentPage() {

        const nextId = getPageId();

        if (state.currentPageId !== nextId) {
            state.currentPageId = nextId;
        }

        if (!initializeCanvas()) return;

        redraw();
    }


    /* ---------- 4. COORDINATE CONVERSION ---------- */

    function getCanvasPoint(event) {

        const rect = elements.canvas.getBoundingClientRect();

        if (!rect.width || !rect.height) {
            return null;
        }

        return {
            x: (event.clientX - rect.left) *
                (elements.canvas.width / rect.width),

            y: (event.clientY - rect.top) *
                (elements.canvas.height / rect.height)
        };
    }


    /* ---------- 5. DRAWING CONFIGURATION ---------- */

    function getStrokeSettings(action, width) {

        if (action.type === "highlight") {

            return {
                color: "rgba(255, 220, 35, 0.35)",
                width: Math.max(8, width * 0.025)
            };

        }

        return {
            color: action.color,
            width: Math.max(2, width * 0.003)
        };
    }


    /* ---------- 6. DRAW FREEHAND ACTION ---------- */

    function drawStroke(context, action) {

        if (!action.points || action.points.length < 1) {
            return;
        }

        const settings = getStrokeSettings(
            action,
            elements.canvas.width
        );

        context.save();

        context.lineCap = "round";
        context.lineJoin = "round";

        context.strokeStyle = settings.color;
        context.lineWidth = settings.width;

        context.beginPath();

        context.moveTo(
            action.points[0].x,
            action.points[0].y
        );

        if (action.points.length === 1) {

            const point = action.points[0];

            context.lineTo(
                point.x + 0.1,
                point.y + 0.1
            );

        } else {

            for (let i = 1; i < action.points.length; i++) {

                context.lineTo(
                    action.points[i].x,
                    action.points[i].y
                );

            }

        }

        context.stroke();

        context.restore();
    }


    /* ---------- 7. DRAW TEXT ACTION ---------- */

    function drawText(context, action, canvasWidth) {

        context.save();

        const fontSize = Math.max(
            18,
            canvasWidth * 0.025
        );

        context.font = `600 ${fontSize}px Arial, sans-serif`;

        context.fillStyle = action.color;

        context.textBaseline = "top";

        context.fillText(
            action.text,
            action.x,
            action.y
        );

        context.restore();
    }


    /* ---------- 8. REDRAW ALL ANNOTATIONS ---------- */

    function redraw() {

        if (!ctx || elements.canvas.hidden) return;

        ctx.clearRect(
            0,
            0,
            elements.canvas.width,
            elements.canvas.height
        );

        const actions = getCurrentActions();

        for (const action of actions) {

            if (action.type === "text") {

                drawText(
                    ctx,
                    action,
                    elements.canvas.width
                );

            } else {

                drawStroke(ctx, action);

            }
        }
    }


    /* ---------- 9. SELECT TOOL ---------- */

    function setTool(tool) {

        if (!["pen", "highlight", "text"].includes(tool)) {
            return;
        }

        state.tool = tool;

        if (elements.canvas) {

            elements.canvas.style.cursor =
                tool === "text" ? "text" : "crosshair";

        }

        console.log("Annotation tool:", tool);
    }


    /* ---------- 10. POINTER DOWN ---------- */

    function handlePointerDown(event) {

        if (!initializeCanvas()) return;

        event.preventDefault();

        const point = getCanvasPoint(event);

        if (!point) return;

        if (state.tool === "text") {

            const text = window.prompt(
                "Enter your annotation:"
            );

            if (!text || !text.trim()) return;

            getCurrentActions().push({
                type: "text",
                text: text.trim(),
                x: point.x,
                y: point.y,
                color: state.textColor
            });

            redraw();

            return;
        }

        state.drawing = true;

        state.currentAction = {
            type: state.tool,
            color: state.color,
            points: [point]
        };

        getCurrentActions().push(
            state.currentAction
        );

        elements.canvas.setPointerCapture?.(event.pointerId);

        redraw();
    }


    /* ---------- 11. POINTER MOVE ---------- */

    function handlePointerMove(event) {

        if (!state.drawing || !state.currentAction) {
            return;
        }

        event.preventDefault();

        const point = getCanvasPoint(event);

        if (!point) return;

        state.currentAction.points.push(point);

        redraw();
    }


    /* ---------- 12. POINTER UP ---------- */

    function handlePointerUp(event) {

        if (!state.drawing) return;

        state.drawing = false;

        if (
            elements.canvas.hasPointerCapture?.(event.pointerId)
        ) {
            elements.canvas.releasePointerCapture(event.pointerId);
        }

        state.currentAction = null;

        redraw();
    }


    /* ---------- 13. UNDO ---------- */

    function undo() {

        const actions = getCurrentActions();

        if (!actions.length) {
            showMessage("Nothing to undo.");
            return;
        }

        actions.pop();

        redraw();

        showMessage("Last annotation removed.");
    }


    /* ---------- 14. CLEAR ---------- */

    function clearAnnotations() {

        const actions = getCurrentActions();

        if (!actions.length) {
            showMessage("No annotations to clear.");
            return;
        }

        const confirmed = window.confirm(
            "Clear all annotations on this page?"
        );

        if (!confirmed) return;

        actions.length = 0;

        redraw();

        showMessage("Annotations cleared.");
    }


    /* ---------- 15. NOTIFICATIONS ---------- */

    function showMessage(message) {

        if (window.DocsScanner?.showToast) {
            window.DocsScanner.showToast(message);
        } else {
            console.info(message);
        }
    }


    /* ---------- 16. EXPORT ANNOTATION DATA ---------- */

    function getActions(pageId = state.currentPageId) {

        const actions = state.actions.get(pageId) || [];

        // Return a copy so export operations cannot
        // accidentally modify the original annotations.

        return actions.map(action => ({
            ...action,

            points: action.points
                ? action.points.map(point => ({
                    x: point.x,
                    y: point.y
                }))
                : undefined
        }));
    }


    /* ---------- 17. DRAW ON EXPORT CANVAS ---------- */

    function drawActionsOnCanvas(
        context,
        actions,
        targetWidth,
        targetHeight,
        sourceWidth,
        sourceHeight
    ) {

        if (!sourceWidth || !sourceHeight) {
            throw new Error("Invalid annotation dimensions.");
        }

        const scaleX = targetWidth / sourceWidth;
        const scaleY = targetHeight / sourceHeight;

        context.save();

        context.scale(scaleX, scaleY);

        for (const action of actions) {

            if (action.type === "text") {

                drawText(
                    context,
                    action,
                    sourceWidth
                );

            } else {

                drawStroke(context, action);

            }

        }

        context.restore();
    }


    /* ---------- 18. CREATE ANNOTATED EXPORT ---------- */

    function createAnnotatedCanvas(pageId, baseCanvas) {

        const appState = window.DocsScanner?.state;

        const page = appState?.pages?.find(
            item => item.id === pageId
        );

        const width =
            baseCanvas?.width ||
            page?.width;

        const height =
            baseCanvas?.height ||
            page?.height;

        if (!width || !height) {
            throw new Error("Unable to determine page dimensions.");
        }

        const output = document.createElement("canvas");

        output.width = width;
        output.height = height;

        const context = output.getContext("2d");

        if (!context) {
            throw new Error("Export canvas unavailable.");
        }

        if (baseCanvas) {

            context.drawImage(
                baseCanvas,
                0,
                0,
                width,
                height
            );

        } else if (page?.blob) {

            // A base canvas should be provided for reliable
            // image export. This branch is intentionally
            // not used for asynchronous image loading.

            throw new Error(
                "Provide a processed base canvas for export."
            );

        } else {

            throw new Error("Base scan image is unavailable.");

        }

        const actions = getActions(pageId);

        drawActionsOnCanvas(
            context,
            actions,
            width,
            height,
            elements.canvas.width,
            elements.canvas.height
        );

        return output;
    }


    /* ---------- 19. REMOVE PAGE ANNOTATIONS ---------- */

    function removePage(pageId) {

        state.actions.delete(pageId);

        if (state.currentPageId === pageId) {
            state.currentPageId = null;
            activateCurrentPage();
        }
    }


    /* ---------- 20. REMOVE ALL ANNOTATIONS ---------- */

    function clearAll() {

        state.actions.clear();

        activateCurrentPage();
    }


    /* ---------- 21. EVENT LISTENERS ---------- */

    function initializeEvents() {

        elements.canvas.addEventListener(
            "pointerdown",
            handlePointerDown
        );

        elements.canvas.addEventListener(
            "pointermove",
            handlePointerMove
        );

        elements.canvas.addEventListener(
            "pointerup",
            handlePointerUp
        );

        elements.canvas.addEventListener(
            "pointercancel",
            handlePointerUp
        );

        elements.pen.addEventListener(
            "click",
            () => setTool("pen")
        );

        elements.highlight.addEventListener(
            "click",
            () => setTool("highlight")
        );

        elements.text.addEventListener(
            "click",
            () => setTool("text")
        );

        elements.undo.addEventListener(
            "click",
            undo
        );

        elements.clear.addEventListener(
            "click",
            clearAnnotations
        );

        // Keep compatibility with the main application controller.

        document.addEventListener(
            "scanner:annotation-tool",
            event => {
                setTool(event.detail?.tool);
            }
        );

        // React to image changes.

        elements.image.addEventListener(
            "load",
            activateCurrentPage
        );

        // Detect image visibility/source changes.

        const observer = new MutationObserver(() => {

            if (
                !elements.image.hidden &&
                elements.image.complete
            ) {
                activateCurrentPage();
            } else {
                elements.canvas.hidden = true;
            }

        });

        observer.observe(elements.image, {
            attributes: true,
            attributeFilter: ["src", "hidden"]
        });

    }


    /* ---------- 22. INITIALIZE ---------- */

    function initialize() {

        if (state.initialized) return;

        if (
            !elements.canvas ||
            !elements.paper ||
            !elements.image
        ) {
            console.error("Annotation elements missing.");
            return;
        }

        initializeEvents();

        state.initialized = true;

        console.log("Annotation Engine initialized.");
    }


    /* ---------- 23. PUBLIC API ---------- */

    initialize();

    return {

        setTool,

        activateCurrentPage,

        undo,

        clearAnnotations,

        clearAll,

        removePage,

        getActions,

        createAnnotatedCanvas,

        redraw,

        state

    };

})();

console.log("Annotation Engine loaded.");
