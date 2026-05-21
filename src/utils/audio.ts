/**
 * Downsamples float32 mono audio channel to 16000Hz and converts to Int16 PCM array.
 */
export function downsampleTo16kPCM(
  buffer: Float32Array,
  inputSampleRate: number
): Int16Array {
  const outputSampleRate = 16000;
  if (inputSampleRate === outputSampleRate) {
    return convertFloat32ToInt16(buffer);
  }

  const sampleRateRatio = inputSampleRate / outputSampleRate;
  const newLength = Math.round(buffer.length / sampleRateRatio);
  const result = new Int16Array(newLength);

  let offsetResult = 0;
  let offsetBuffer = 0;

  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.round((offsetResult + 1) * sampleRateRatio);
    let accum = 0;
    let count = 0;

    for (let i = offsetBuffer; i < nextOffsetBuffer && i < buffer.length; i++) {
      accum += buffer[i];
      count++;
    }

    const val = Math.max(-1, Math.min(1, accum / (count || 1)));
    result[offsetResult] = val < 0 ? val * 0x8000 : val * 0x7fff;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }

  return result;
}

/**
 * Direct conversion from Float32 to Int16 PCM.
 */
function convertFloat32ToInt16(buffer: Float32Array): Int16Array {
  const buf = new Int16Array(buffer.length);
  for (let i = 0; i < buffer.length; i++) {
    const val = Math.max(-1, Math.min(1, buffer[i]));
    buf[i] = val < 0 ? val * 0x8000 : val * 0x7fff;
  }
  return buf;
}

/**
 * Encodes an Int16Array PCM buffer to base64 string.
 */
export function int16ToBase64(int16Array: Int16Array): string {
  const buffer = int16Array.buffer;
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const len = bytes.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}
