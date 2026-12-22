// Camera QR reading with the browser's built-in barcode reader (BarcodeDetector).
// Chrome on Android, ChromeOS and macOS and Edge on Android have it; Chrome and Edge on Windows desktop and Firefox do not,
// so those keep using a USB / Bluetooth QR scanner or typing the ID.

interface DetectedCode { rawValue: string }
interface BarcodeDetectorLike { detect(source: CanvasImageSource): Promise<DetectedCode[]> }
interface BarcodeDetectorClass {
  new (options?: { formats?: string[] }): BarcodeDetectorLike
  getSupportedFormats?: () => Promise<string[]>
}

export const detectorClass = () => (typeof window !== 'undefined' ? (window as unknown as { BarcodeDetector?: BarcodeDetectorClass }).BarcodeDetector : undefined)

export type CameraScanSupport = 'yes' | 'no-reader' | 'no-camera' | 'insecure'

/** Whether this browser can read QR codes from the camera, and why not. */
export async function cameraScanSupport(): Promise<CameraScanSupport> {
  if (typeof window === 'undefined') return 'no-reader'
  if (!window.isSecureContext) return 'insecure'
  if (!navigator.mediaDevices?.getUserMedia) return 'no-camera'
  const Detector = detectorClass()
  if (!Detector) return 'no-reader'
  try {
    const formats = (await Detector.getSupportedFormats?.()) ?? ['qr_code']
    return formats.includes('qr_code') ? 'yes' : 'no-reader'
  } catch {
    return 'no-reader'
  }
}

export const CAMERA_SUPPORT_MESSAGE: Record<Exclude<CameraScanSupport, 'yes'>, string> = {
  'no-reader': 'This browser cannot read QR codes from the camera. Use a USB or Bluetooth QR scanner, or type the ID. Chrome on an Android phone or tablet can scan with its camera.',
  'no-camera': 'No camera is available in this browser. Use a QR scanner or type the ID.',
  insecure: 'The camera only works on a secure (https) address. Use a QR scanner or type the ID, or open SENTRAVA on its https address.',
}
