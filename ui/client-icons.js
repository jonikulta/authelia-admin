const tones = ['accent', 'green', 'blue', 'amber', 'red']

export function clientMark(client, h) {
  const name = String(client?.client_name || client?.client_id || '').trim()
  const words = name.split(/[\s._-]+/).filter(Boolean)
  const initials =
    words
      .slice(0, 2)
      .map((word) => Array.from(word)[0])
      .join('')
      .toUpperCase() || '?'
  let hash = 0
  for (const char of String(client?.client_id || name))
    hash = (Math.imul(hash, 31) + char.codePointAt(0)) >>> 0
  return {
    tone: tones[hash % tones.length],
    mark: `<span aria-hidden="true" class="ed-mark">${h(initials)}</span>`,
  }
}

// Inspect real alpha rather than guessing from an extension. Only draw decoded
// pixels, never HTML or an inline SVG from the application.
async function bestIcon(candidates) {
  let fallback
  for (const src of candidates) {
    const img = new Image()
    img.src = src
    try {
      await img.decode()
      if (!img.naturalWidth || !img.naturalHeight) continue
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 64
      const ctx = canvas.getContext('2d')
      const scale = 64 / Math.max(img.naturalWidth, img.naturalHeight)
      const width = img.naturalWidth * scale,
        height = img.naturalHeight * scale
      const x = (64 - width) / 2,
        y = (64 - height) / 2
      ctx.drawImage(img, x, y, width, height)
      // Letterboxing a rectangular logo also creates clear pixels outside the image.
      const pixels = ctx.getImageData(Math.ceil(x), Math.ceil(y), Math.floor(width), Math.floor(height)).data
      let clear = 0,
        visible = 0
      for (let i = 3; i < pixels.length; i += 4) {
        if (pixels[i] < 32) clear++
        if (pixels[i] > 96) visible++
      }
      if (visible < 40) continue
      if (clear > 40) return canvas
      fallback ??= canvas
    } catch {
      /* Unsupported or malformed icon. Try the next candidate. */
    }
  }
  return fallback
}

export function loadClientIcons(records, api) {
  const queue = [...document.querySelectorAll('button.ed-client .ed-mark')]
    .map((mark, index) => ({ mark, index }))
    .filter(({ index }) => records[index]?.redirect_uris?.length)
  async function worker() {
    while (queue.length) {
      const { mark, index } = queue.shift()
      if (!mark.isConnected) return
      try {
        const { icons } = await api('client-icons', { index })
        if (!mark.isConnected) return
        const icon = await bestIcon(icons)
        if (icon) mark.replaceChildren(icon)
      } catch {
        /* Keep initials when the application is unavailable. */
      }
    }
  }
  for (let i = 0; i < 3; i++) worker()
}
