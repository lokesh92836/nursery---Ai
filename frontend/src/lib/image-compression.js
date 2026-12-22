export function fitDimensions(width, height, maxDimension = 1600) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { width: maxDimension, height: maxDimension };
  }
  const longest = Math.max(width, height);
  if (longest <= maxDimension) {
    return { width: Math.round(width), height: Math.round(height) };
  }
  const scale = maxDimension / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

export function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Could not read compressed image."));
    reader.readAsDataURL(blob);
  });
}

function loadHtmlImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Could not decode image."));
    };
    img.src = url;
  });
}

export async function compressImageFile(file, options = {}) {
  const lowBandwidth = Boolean(options.lowBandwidth);
  const maxDimension = options.maxDimension || (lowBandwidth ? 960 : 1600);
  const quality = options.quality ?? (lowBandwidth ? 0.6 : 0.8);

  if (typeof document === "undefined" || !file?.type?.startsWith("image/")) {
    const dataUrl = await blobToDataUrl(file);
    return { file, dataUrl, compressed: false };
  }

  let bitmap = null;
  let img = null;
  try {
    if (typeof createImageBitmap === "function") {
      bitmap = await createImageBitmap(file);
    } else {
      img = await loadHtmlImage(file);
    }
    const source = bitmap || img;
    const target = fitDimensions(source.width, source.height, maxDimension);
    const canvas = document.createElement("canvas");
    canvas.width = target.width;
    canvas.height = target.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      const dataUrl = await blobToDataUrl(file);
      return { file, dataUrl, compressed: false };
    }
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, target.width, target.height);
    ctx.drawImage(source, 0, 0, target.width, target.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (!blob) {
      const dataUrl = await blobToDataUrl(file);
      return { file, dataUrl, compressed: false };
    }
    const baseName = (file.name || "photo").replace(/\.[^.]+$/, "");
    const compressedFile = new File([blob], `${baseName}.jpg`, {
      type: "image/jpeg",
      lastModified: Date.now(),
    });
    const dataUrl = await blobToDataUrl(compressedFile);
    return {
      file: compressedFile,
      dataUrl,
      compressed: true,
      width: target.width,
      height: target.height,
      sizeBytes: compressedFile.size,
    };
  } finally {
    bitmap?.close?.();
  }
}
