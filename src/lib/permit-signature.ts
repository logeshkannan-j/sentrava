const INK = '#13213A'

/** Renders a typed name in handwriting style as a PNG, so typed signatures print like drawn ones. */
export function typedSignatureImage(name: string): string {
  const canvas = document.createElement('canvas')
  canvas.width = 720
  canvas.height = 180
  const context = canvas.getContext('2d')
  if (!context) return ''
  context.fillStyle = INK
  context.textBaseline = 'middle'
  context.textAlign = 'center'
  let size = 84
  const font = (px: number) => `italic 600 ${px}px "Segoe Script", "Brush Script MT", "Lucida Handwriting", cursive`
  context.font = font(size)
  while (context.measureText(name).width > canvas.width - 40 && size > 28) {
    size -= 4
    context.font = font(size)
  }
  context.fillText(name, canvas.width / 2, canvas.height / 2)
  return canvas.toDataURL('image/png')
}
