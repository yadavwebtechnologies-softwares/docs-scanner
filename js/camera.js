let activeStream = null;

export async function startCamera(videoElement, opts = {}) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Camera API not supported in this browser');
  }
  stopCamera();

  const facingMode = opts.facingMode || 'environment';
  const constraints = {
    video: {
      facingMode: { ideal: facingMode },
      width: { ideal: 1920 },
      height: { ideal: 1080 },
    },
    audio: false,
  };

  try {
    activeStream = await navigator.mediaDevices.getUserMedia(constraints);
  } catch {
    activeStream = await navigator.mediaDevices.getUserMedia({ video: true });
  }

  videoElement.srcObject = activeStream;
  await videoElement.play();
  return activeStream;
}

export function stopCamera() {
  if (activeStream) {
    activeStream.getTracks().forEach((t) => t.stop());
    activeStream = null;
  }
}

export function captureFrame(videoElement) {
  const width = videoElement.videoWidth;
  const height = videoElement.videoHeight;
  if (!width || !height) throw new Error('Camera is not ready yet');

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d').drawImage(videoElement, 0, 0, width, height);
  return canvas;
}
