export type ImageBlobDecoder = (blob: Blob) => Promise<boolean>;

export function canUseObjectUrls() {
  return typeof URL !== "undefined"
    && typeof URL.createObjectURL === "function"
    && typeof URL.revokeObjectURL === "function";
}

async function decodeImageBlobInBrowser(blob: Blob) {
  if (!canUseObjectUrls()) return false;

  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(blob);
      bitmap.close();
      return true;
    } catch {
      // Safari support varies by image codec; fall through to Image.decode().
    }
  }

  if (typeof Image === "undefined") return false;
  const objectUrl = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = objectUrl;
    if (typeof image.decode === "function") {
      await image.decode();
      return true;
    }
    return await new Promise<boolean>((resolve) => {
      image.onload = () => resolve(true);
      image.onerror = () => resolve(false);
    });
  } catch {
    return false;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

let imageBlobDecoder: ImageBlobDecoder = decodeImageBlobInBrowser;

export async function decodeSessionImageBlob(blob: Blob) {
  if (!(blob instanceof Blob) || blob.size <= 0) throw new Error("Image blob was empty");
  const decoded = await imageBlobDecoder(blob);
  if (!decoded) throw new Error("Image blob was not browser-decodable");
}

export function setSessionImageBlobDecoderForTests(decoder: ImageBlobDecoder | null) {
  imageBlobDecoder = decoder || decodeImageBlobInBrowser;
}
