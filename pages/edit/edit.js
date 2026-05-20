Page({
  data: {
    imageUrl: '',
    canvasWidth: 0,
    canvasHeight: 0,
    currentTool: 'filter',
    currentFilter: 'none',
    eraserSize: 15,
    drawColor: '#ff4444',
    drawSize: 4,
    textColor: '#ffffff',
    textSize: 24,
    textInput: '',
    cropRatio: 'free',
    cropX: 30,
    cropY: 30,
    cropW: 200,
    cropH: 200,
    canUndo: false,
    activeText: null
  },

  eraserPaths: [],
  isDrawing: false,
  canvas: null,
  ctx: null,
  originalPixels: null,
  initialPixels: null,
  imgNaturalWidth: 0,
  imgNaturalHeight: 0,
  lastDrawPoint: null,
  cropDragMode: '',
  cropLastTouchX: 0,
  cropLastTouchY: 0,
  cropSnapshotX: 0,
  cropSnapshotY: 0,
  cropSnapshotW: 0,
  cropSnapshotH: 0,
  historyStack: [],
  maxHistory: 20,

  onLoad(options) {
    if (options.image) {
      this.setData({ imageUrl: decodeURIComponent(options.image) })
      this.initCanvas()
    }
  },

  onUnload() {
    this.canvas = null
    this.ctx = null
    this.originalPixels = null
    this.initialPixels = null
  },

  onHide() {
    this.isDrawing = false
  },

  initCanvas() {
    const query = wx.createSelectorQuery()
    query.select('#editCanvas')
      .fields({ node: true, size: true })
      .exec((res) => {
        if (!res[0]) return
        const canvas = res[0].node
        const ctx = canvas.getContext('2d')
        this.canvas = canvas
        this.ctx = ctx

        const systemInfo = wx.getSystemInfoSync()
        const dpr = systemInfo.pixelRatio
        const maxWidth = systemInfo.windowWidth - 20
        const maxHeight = systemInfo.windowHeight - 320

        wx.getImageInfo({
          src: this.data.imageUrl,
          success: (imgRes) => {
            const img = canvas.createImage()
            img.onload = () => {
              const imgW = imgRes.width
              const imgH = imgRes.height
              this.imgNaturalWidth = imgW
              this.imgNaturalHeight = imgH

              let drawW = maxWidth
              let drawH = (imgH / imgW) * maxWidth
              if (drawH > maxHeight) {
                drawH = maxHeight
                drawW = (imgW / imgH) * maxHeight
              }
              drawW = Math.round(drawW)
              drawH = Math.round(drawH)

              this.setData({ canvasWidth: drawW, canvasHeight: drawH })

              this.setData({
                cropX: Math.round(drawW * 0.1),
                cropY: Math.round(drawH * 0.1),
                cropW: Math.round(drawW * 0.8),
                cropH: Math.round(drawH * 0.8)
              })

              canvas.width = drawW * dpr
              canvas.height = drawH * dpr
              ctx.scale(dpr, dpr)
              ctx.drawImage(img, 0, 0, drawW, drawH)

              ctx.save()
              ctx.setTransform(1, 0, 0, 1, 0, 0)
              this.originalPixels = ctx.getImageData(0, 0, canvas.width, canvas.height)
              this.initialPixels = ctx.getImageData(0, 0, canvas.width, canvas.height)
              ctx.restore()

              this.historyStack = []
              this.pushHistory()
            }
            img.src = this.data.imageUrl
          }
        })
      })
  },

  setTool(e) {
    const newTool = e.currentTarget.dataset.tool
    const oldTool = this.data.currentTool

    if (oldTool === 'crop' && newTool !== 'crop') {
      this.restoreCanvasFromPixels()
    }

    if (oldTool === 'text' && newTool !== 'text') {
      if (this._activeTextData) {
        this.confirmText()
      }
      this.setData({ activeText: null })
    }

    this.setData({ currentTool: newTool })

    if (newTool === 'crop') {
      this.drawCropOverlay()
    }
  },

  onTouchStart(e) {
    const tool = this.data.currentTool
    const touch = e.touches[0]
    if (tool === 'eraser') {
      this.isDrawing = true
      this.eraserPaths = []
      this.eraserPaths.push({ x: touch.x, y: touch.y })
      this.drawEraserMask(touch.x, touch.y)
    } else if (tool === 'draw') {
      this.isDrawing = true
      this.lastDrawPoint = { x: touch.x, y: touch.y }
    } else if (tool === 'text') {
      if (this._activeTextData && this.isTouchOnActiveText(touch.x, touch.y)) {
        this._textDragging = true
        this._textDragLastX = touch.x
        this._textDragLastY = touch.y
      } else if (this.data.textInput) {
        if (this._activeTextData) {
          this.confirmText()
        }
        this.placeText(touch.x, touch.y)
      }
    } else if (tool === 'crop') {
      this.handleCropTouchStart(touch.x, touch.y)
    }
  },

  onTouchMove(e) {
    const tool = this.data.currentTool
    const touch = e.touches[0]
    if (tool === 'eraser' && this.isDrawing) {
      this.eraserPaths.push({ x: touch.x, y: touch.y })
      this.drawEraserMask(touch.x, touch.y)
    } else if (tool === 'draw' && this.isDrawing) {
      this.drawStroke(this.lastDrawPoint, { x: touch.x, y: touch.y })
      this.lastDrawPoint = { x: touch.x, y: touch.y }
    } else if (tool === 'crop') {
      this.handleCropTouchMove(touch.x, touch.y)
    } else if (tool === 'text' && this._textDragging) {
      const dx = touch.x - this._textDragLastX
      const dy = touch.y - this._textDragLastY
      this._activeTextData.x += dx
      this._activeTextData.y += dy
      this._textDragLastX = touch.x
      this._textDragLastY = touch.y
      this.drawActiveText()
    }
  },

  onTouchEnd() {
    const tool = this.data.currentTool
    if (tool === 'eraser' && this.isDrawing) {
      this.isDrawing = false
      this.applyInpaint()
    } else if (tool === 'draw') {
      this.isDrawing = false
      this.lastDrawPoint = null
      this.updatePixelsCache()
      this.pushHistory()
    } else if (tool === 'crop') {
      this.cropDragMode = ''
    } else if (tool === 'text') {
      this._textDragging = false
    }
  },

  // ============ 滤镜 ============

  applyFilter(e) {
    const filter = e.currentTarget.dataset.filter
    this.setData({ currentFilter: filter })

    const ctx = this.ctx
    const canvas = this.canvas
    if (!ctx || !canvas) return

    if (filter === 'none') {
      ctx.save()
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.putImageData(this.initialPixels, 0, 0)
      ctx.restore()
      this.updatePixelsCache()
      this.pushHistory()
      return
    }

    const dpr = wx.getSystemInfoSync().pixelRatio
    const w = canvas.width
    const h = canvas.height

    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    const imgData = ctx.getImageData(0, 0, w, h)
    ctx.restore()

    const data = imgData.data

    if (filter === 'grayscale') {
      for (let i = 0; i < data.length; i += 4) {
        const gray = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114
        data[i] = data[i + 1] = data[i + 2] = gray
      }
    } else if (filter === 'sepia') {
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i], g = data[i + 1], b = data[i + 2]
        data[i] = Math.min(255, r * 0.393 + g * 0.769 + b * 0.189)
        data[i + 1] = Math.min(255, r * 0.349 + g * 0.686 + b * 0.168)
        data[i + 2] = Math.min(255, r * 0.272 + g * 0.534 + b * 0.131)
      }
    } else if (filter === 'warm') {
      for (let i = 0; i < data.length; i += 4) {
        data[i] = Math.min(255, data[i] + 25)
        data[i + 1] = Math.min(255, data[i + 1] + 10)
        data[i + 2] = Math.max(0, data[i + 2] - 15)
      }
    } else if (filter === 'cool') {
      for (let i = 0; i < data.length; i += 4) {
        data[i] = Math.max(0, data[i] - 15)
        data[i + 1] = Math.min(255, data[i + 1] + 5)
        data[i + 2] = Math.min(255, data[i + 2] + 25)
      }
    } else if (filter === 'contrast') {
      const factor = 1.5
      for (let i = 0; i < data.length; i += 4) {
        data[i] = Math.min(255, Math.max(0, factor * (data[i] - 128) + 128))
        data[i + 1] = Math.min(255, Math.max(0, factor * (data[i + 1] - 128) + 128))
        data[i + 2] = Math.min(255, Math.max(0, factor * (data[i + 2] - 128) + 128))
      }
    }

    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.putImageData(imgData, 0, 0)
    ctx.restore()

    this.updatePixelsCache()
    this.pushHistory()
  },

  // ============ 裁剪 ============

  setCropRatio(e) {
    const ratio = e.currentTarget.dataset.ratio
    this.setData({ cropRatio: ratio })

    const w = this.data.canvasWidth
    const h = this.data.canvasHeight

    if (ratio === 'free') {
      this.setData({
        cropX: Math.round(w * 0.1),
        cropY: Math.round(h * 0.1),
        cropW: Math.round(w * 0.8),
        cropH: Math.round(h * 0.8)
      })
    } else {
      const parts = ratio.split(':')
      const rw = parseInt(parts[0])
      const rh = parseInt(parts[1])
      const targetRatio = rw / rh
      let newW = w * 0.8
      let newH = newW / targetRatio
      if (newH > h * 0.8) {
        newH = h * 0.8
        newW = newH * targetRatio
      }
      this.setData({
        cropX: Math.round((w - newW) / 2),
        cropY: Math.round((h - newH) / 2),
        cropW: Math.round(newW),
        cropH: Math.round(newH)
      })
    }

    this.drawCropOverlay()
  },

  restoreCanvasFromPixels() {
    const ctx = this.ctx
    if (!ctx || !this.originalPixels) return
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.putImageData(this.originalPixels, 0, 0)
    ctx.restore()
  },

  drawCropOverlay() {
    const ctx = this.ctx
    if (!ctx) return

    this.restoreCanvasFromPixels()

    const { cropX, cropY, cropW, cropH } = this.data
    const canvasW = this.data.canvasWidth
    const canvasH = this.data.canvasHeight

    ctx.fillStyle = 'rgba(0, 0, 0, 0.5)'
    ctx.fillRect(0, 0, canvasW, cropY)
    ctx.fillRect(0, cropY, cropX, cropH)
    ctx.fillRect(cropX + cropW, cropY, canvasW - cropX - cropW, cropH)
    ctx.fillRect(0, cropY + cropH, canvasW, canvasH - cropY - cropH)

    ctx.strokeStyle = '#ffffff'
    ctx.lineWidth = 2
    ctx.strokeRect(cropX, cropY, cropW, cropH)

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.4)'
    ctx.lineWidth = 1
    const thirdW = cropW / 3
    const thirdH = cropH / 3
    for (let i = 1; i <= 2; i++) {
      ctx.beginPath()
      ctx.moveTo(cropX + thirdW * i, cropY)
      ctx.lineTo(cropX + thirdW * i, cropY + cropH)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(cropX, cropY + thirdH * i)
      ctx.lineTo(cropX + cropW, cropY + thirdH * i)
      ctx.stroke()
    }

    const cornerLen = 16
    const cornerWidth = 3
    ctx.strokeStyle = '#ffffff'
    ctx.lineWidth = cornerWidth
    ctx.lineCap = 'round'

    const corners = [
      { x: cropX, y: cropY, dx: 1, dy: 1 },
      { x: cropX + cropW, y: cropY, dx: -1, dy: 1 },
      { x: cropX, y: cropY + cropH, dx: 1, dy: -1 },
      { x: cropX + cropW, y: cropY + cropH, dx: -1, dy: -1 }
    ]
    for (const c of corners) {
      ctx.beginPath()
      ctx.moveTo(c.x, c.y)
      ctx.lineTo(c.x + cornerLen * c.dx, c.y)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(c.x, c.y)
      ctx.lineTo(c.x, c.y + cornerLen * c.dy)
      ctx.stroke()
    }
  },

  handleCropTouchStart(x, y) {
    const { cropX, cropY, cropW, cropH } = this.data
    const handleR = 24

    const handles = [
      { name: 'tl', hx: cropX, hy: cropY },
      { name: 'tr', hx: cropX + cropW, hy: cropY },
      { name: 'bl', hx: cropX, hy: cropY + cropH },
      { name: 'br', hx: cropX + cropW, hy: cropY + cropH }
    ]

    for (const h of handles) {
      if (Math.abs(x - h.hx) < handleR && Math.abs(y - h.hy) < handleR) {
        this.cropDragMode = h.name
        this.cropLastTouchX = x
        this.cropLastTouchY = y
        this.cropSnapshotX = cropX
        this.cropSnapshotY = cropY
        this.cropSnapshotW = cropW
        this.cropSnapshotH = cropH
        return
      }
    }

    if (x >= cropX && x <= cropX + cropW && y >= cropY && y <= cropY + cropH) {
      this.cropDragMode = 'move'
      this.cropLastTouchX = x
      this.cropLastTouchY = y
      this.cropSnapshotX = cropX
      this.cropSnapshotY = cropY
      this.cropSnapshotW = cropW
      this.cropSnapshotH = cropH
    }
  },

  handleCropTouchMove(x, y) {
    if (!this.cropDragMode) return

    const dx = x - this.cropLastTouchX
    const dy = y - this.cropLastTouchY
    const minSize = 50
    const canvasW = this.data.canvasWidth
    const canvasH = this.data.canvasHeight

    let { cropSnapshotX: sx, cropSnapshotY: sy, cropSnapshotW: sw, cropSnapshotH: sh } = this
    let newX, newY, newW, newH

    if (this.cropDragMode === 'move') {
      newX = sx + dx
      newY = sy + dy
      newX = Math.max(0, Math.min(newX, canvasW - sw))
      newY = Math.max(0, Math.min(newY, canvasH - sh))
      newW = sw
      newH = sh
    } else {
      newX = sx
      newY = sy
      newW = sw
      newH = sh

      if (this.cropDragMode === 'tl') {
        newX = Math.max(0, sx + dx)
        newY = Math.max(0, sy + dy)
        newW = sw + (sx - newX)
        newH = sh + (sy - newY)
        if (newW < minSize) { newW = minSize; newX = sx + sw - minSize }
        if (newH < minSize) { newH = minSize; newY = sy + sh - minSize }
      } else if (this.cropDragMode === 'tr') {
        newY = Math.max(0, sy + dy)
        newW = Math.min(canvasW - sx, Math.max(minSize, sw + dx))
        newH = sh + (sy - newY)
        if (newH < minSize) { newH = minSize; newY = sy + sh - minSize }
      } else if (this.cropDragMode === 'bl') {
        newX = Math.max(0, sx + dx)
        newW = sw + (sx - newX)
        newH = Math.min(canvasH - sy, Math.max(minSize, sh + dy))
        if (newW < minSize) { newW = minSize; newX = sx + sw - minSize }
      } else if (this.cropDragMode === 'br') {
        newW = Math.min(canvasW - sx, Math.max(minSize, sw + dx))
        newH = Math.min(canvasH - sy, Math.max(minSize, sh + dy))
      }

      if (this.data.cropRatio !== 'free') {
        const parts = this.data.cropRatio.split(':')
        const targetRatio = parseInt(parts[0]) / parseInt(parts[1])
        newH = Math.round(newW / targetRatio)
        if (newY + newH > canvasH) {
          newH = canvasH - newY
          newW = Math.round(newH * targetRatio)
        }
        if (newX + newW > canvasW) {
          newW = canvasW - newX
          newH = Math.round(newW / targetRatio)
        }
      }
    }

    this.setData({
      cropX: Math.round(newX),
      cropY: Math.round(newY),
      cropW: Math.round(newW),
      cropH: Math.round(newH)
    })

    this.drawCropOverlay()
  },

  confirmCrop() {
    const ctx = this.ctx
    const canvas = this.canvas
    if (!ctx || !canvas) return

    this.restoreCanvasFromPixels()

    const dpr = wx.getSystemInfoSync().pixelRatio
    const cropX = this.data.cropX
    const cropY = this.data.cropY
    const cropW = this.data.cropW
    const cropH = this.data.cropH

    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    const imgData = ctx.getImageData(cropX * dpr, cropY * dpr, cropW * dpr, cropH * dpr)
    ctx.restore()

    const maxWidth = wx.getSystemInfoSync().windowWidth - 20
    const maxHeight = wx.getSystemInfoSync().windowHeight - 320

    let newW = maxWidth
    let newH = (cropH / cropW) * maxWidth
    if (newH > maxHeight) {
      newH = maxHeight
      newW = (cropW / cropH) * maxHeight
    }
    newW = Math.round(newW)
    newH = Math.round(newH)

    this.setData({ canvasWidth: newW, canvasHeight: newH, currentTool: 'filter' })

    canvas.width = newW * dpr
    canvas.height = newH * dpr
    ctx.scale(dpr, dpr)

    const tmpCanvas = wx.createOffscreenCanvas({ type: '2d', width: cropW * dpr, height: cropH * dpr })
    const tmpCtx = tmpCanvas.getContext('2d')
    tmpCtx.putImageData(imgData, 0, 0)

    const resultImg = canvas.createImage()
    resultImg.onload = () => {
      ctx.drawImage(resultImg, 0, 0, newW, newH)
      this.updatePixelsCache()
      this.pushHistory()
      wx.showToast({ title: '裁剪完成', icon: 'success', duration: 1000 })
    }
    resultImg.src = tmpCanvas.toDataURL()
  },

  // ============ 涂鸦 ============

  setDrawColor(e) {
    this.setData({ drawColor: e.currentTarget.dataset.color })
  },

  setDrawSize(e) {
    this.setData({ drawSize: e.detail.value })
  },

  drawStroke(from, to) {
    const ctx = this.ctx
    if (!ctx || !from) return
    ctx.strokeStyle = this.data.drawColor
    ctx.lineWidth = this.data.drawSize
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.beginPath()
    ctx.moveTo(from.x, from.y)
    ctx.lineTo(to.x, to.y)
    ctx.stroke()
  },

  // ============ 文字 ============

  onTextInput(e) {
    this.setData({ textInput: e.detail.value })
  },

  setTextColor(e) {
    this.setData({ textColor: e.currentTarget.dataset.color })
  },

  setTextSize(e) {
    this.setData({ textSize: e.detail.value })
  },

  placeText(x, y) {
    const ctx = this.ctx
    const canvas = this.canvas
    if (!ctx || !canvas) return

    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    this._textSnapshot = ctx.getImageData(0, 0, canvas.width, canvas.height)
    ctx.restore()

    this._activeTextData = {
      text: this.data.textInput,
      x: x,
      y: y,
      color: this.data.textColor,
      size: this.data.textSize
    }

    this.drawActiveText()
  },

  drawActiveText() {
    const ctx = this.ctx
    const canvas = this.canvas
    const at = this._activeTextData
    if (!ctx || !canvas || !at) return

    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.putImageData(this._textSnapshot, 0, 0)
    ctx.restore()

    ctx.font = `bold ${at.size}px sans-serif`
    ctx.fillStyle = at.color
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(at.text, at.x, at.y)

    const metrics = ctx.measureText(at.text)
    const tw = metrics.width
    const th = at.size
    const pad = 8
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.6)'
    ctx.lineWidth = 1
    ctx.setLineDash([4, 4])
    ctx.strokeRect(at.x - tw / 2 - pad, at.y - th / 2 - pad, tw + pad * 2, th + pad * 2)
    ctx.setLineDash([])

    this.setData({ activeText: at })
  },

  isTouchOnActiveText(x, y) {
    const at = this._activeTextData
    if (!at) return false
    const ctx = this.ctx
    if (!ctx) return false
    ctx.font = `bold ${at.size}px sans-serif`
    const tw = ctx.measureText(at.text).width
    const th = at.size
    const pad = 12
    return x >= at.x - tw / 2 - pad && x <= at.x + tw / 2 + pad &&
           y >= at.y - th / 2 - pad && y <= at.y + th / 2 + pad
  },

  confirmText() {
    const at = this._activeTextData
    if (!at) return
    const ctx = this.ctx
    const canvas = this.canvas
    if (!ctx || !canvas) return

    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.putImageData(this._textSnapshot, 0, 0)
    ctx.restore()

    ctx.font = `bold ${at.size}px sans-serif`
    ctx.fillStyle = at.color
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(at.text, at.x, at.y)

    this._activeTextData = null
    this._textSnapshot = null
    this._textDragging = false
    this.setData({ activeText: null })
    this.updatePixelsCache()
    this.pushHistory()
    wx.showToast({ title: '已添加', icon: 'success', duration: 800 })
  },

  // ============ 消水印 ============

  setEraserSize(e) {
    this.setData({ eraserSize: e.detail.value })
  },

  drawEraserMask(x, y) {
    const ctx = this.ctx
    if (!ctx) return
    ctx.fillStyle = 'rgba(102, 126, 234, 0.35)'
    ctx.beginPath()
    ctx.arc(x, y, this.data.eraserSize, 0, 2 * Math.PI)
    ctx.fill()
  },

  restoreRegion(sX, sY, sW, sH) {
    const canvas = this.canvas
    const ctx = this.ctx
    const origData = this.originalPixels.data
    const canvasW = canvas.width

    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    const imgData = ctx.getImageData(sX, sY, sW, sH)
    ctx.restore()

    const data = imgData.data
    for (let y = 0; y < sH; y++) {
      for (let x = 0; x < sW; x++) {
        const srcIdx = ((y + sY) * canvasW + (x + sX)) * 4
        const dstIdx = (y * sW + x) * 4
        data[dstIdx] = origData[srcIdx]
        data[dstIdx + 1] = origData[srcIdx + 1]
        data[dstIdx + 2] = origData[srcIdx + 2]
        data[dstIdx + 3] = origData[srcIdx + 3]
      }
    }

    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.putImageData(imgData, sX, sY)
    ctx.restore()
  },

  applyInpaint() {
    if (this.eraserPaths.length === 0) return

    const ctx = this.ctx
    const canvas = this.canvas
    if (!ctx || !canvas) return

    const paths = this.eraserPaths
    const size = this.data.eraserSize
    const dpr = wx.getSystemInfoSync().pixelRatio
    const physSize = Math.round(size * dpr)

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (let i = 0; i < paths.length; i++) {
      const p = paths[i]
      const px = Math.round(p.x * dpr)
      const py = Math.round(p.y * dpr)
      if (px - physSize < minX) minX = px - physSize
      if (py - physSize < minY) minY = py - physSize
      if (px + physSize > maxX) maxX = px + physSize
      if (py + physSize > maxY) maxY = py + physSize
    }

    const canvasPhysW = this.data.canvasWidth * dpr
    const canvasPhysH = this.data.canvasHeight * dpr
    minX = Math.max(0, minX)
    minY = Math.max(0, minY)
    maxX = Math.min(canvasPhysW, maxX)
    maxY = Math.min(canvasPhysH, maxY)

    const pad = physSize * 3
    const sX = Math.max(0, minX - pad)
    const sY = Math.max(0, minY - pad)
    const eX = Math.min(canvasPhysW, maxX + pad)
    const eY = Math.min(canvasPhysH, maxY + pad)
    const sW = eX - sX
    const sH = eY - sY

    if (sW <= 0 || sH <= 0) return

    this.restoreRegion(sX, sY, sW, sH)

    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    const imgData = ctx.getImageData(sX, sY, sW, sH)
    ctx.restore()

    const data = imgData.data
    const mask = new Uint8Array(sW * sH)
    for (let i = 0; i < paths.length; i++) {
      const p = paths[i]
      const cx = Math.round(p.x * dpr) - sX
      const cy = Math.round(p.y * dpr) - sY
      for (let dy = -physSize; dy <= physSize; dy++) {
        for (let dx = -physSize; dx <= physSize; dx++) {
          if (dx * dx + dy * dy > physSize * physSize) continue
          const mx = cx + dx
          const my = cy + dy
          if (mx >= 0 && mx < sW && my >= 0 && my < sH) {
            mask[my * sW + mx] = 1
          }
        }
      }
    }

    const boundary = []
    const queued = new Uint8Array(sW * sH)
    for (let y = 1; y < sH - 1; y++) {
      for (let x = 1; x < sW - 1; x++) {
        const mi = y * sW + x
        if (!mask[mi]) continue
        let found = false
        for (let dy = -1; dy <= 1 && !found; dy++) {
          for (let dx = -1; dx <= 1 && !found; dx++) {
            if (dx === 0 && dy === 0) continue
            const nx = x + dx, ny = y + dy
            if (nx >= 0 && nx < sW && ny >= 0 && ny < sH && !mask[ny * sW + nx]) {
              boundary.push(mi)
              queued[mi] = 1
              found = true
            }
          }
        }
      }
    }

    const sampleR = 7
    const sigma = 3.0
    const sigma2x2 = 2 * sigma * sigma
    const weights = []
    const offsets = []
    for (let dy = -sampleR; dy <= sampleR; dy++) {
      for (let dx = -sampleR; dx <= sampleR; dx++) {
        if (dx === 0 && dy === 0) continue
        const dist2 = dx * dx + dy * dy
        if (dist2 > sampleR * sampleR) continue
        weights.push(Math.exp(-dist2 / sigma2x2))
        offsets.push(dx, dy)
      }
    }

    let queue = boundary
    let maxIter = 200
    while (queue.length > 0 && maxIter-- > 0) {
      const nextQueue = []
      const processed = []

      for (let i = 0; i < queue.length; i++) {
        const mi = queue[i]
        if (!mask[mi]) continue
        const x = mi % sW
        const y = (mi - x) / sW

        let totalR = 0, totalG = 0, totalB = 0, totalWeight = 0
        for (let k = 0; k < offsets.length; k += 2) {
          const nx = x + offsets[k]
          const ny = y + offsets[k + 1]
          if (nx < 0 || nx >= sW || ny < 0 || ny >= sH) continue
          const ni = ny * sW + nx
          if (mask[ni]) continue
          const w = weights[k / 2]
          const idx = ni * 4
          totalR += data[idx] * w
          totalG += data[idx + 1] * w
          totalB += data[idx + 2] * w
          totalWeight += w
        }

        if (totalWeight > 0) {
          const idx = mi * 4
          data[idx] = Math.round(totalR / totalWeight)
          data[idx + 1] = Math.round(totalG / totalWeight)
          data[idx + 2] = Math.round(totalB / totalWeight)
          processed.push(mi)
        }
      }

      for (let i = 0; i < processed.length; i++) {
        const mi = processed[i]
        mask[mi] = 0
        const x = mi % sW
        const y = (mi - x) / sW
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue
            const nx = x + dx, ny = y + dy
            if (nx >= 0 && nx < sW && ny >= 0 && ny < sH) {
              const ni = ny * sW + nx
              if (mask[ni] && !queued[ni]) {
                nextQueue.push(ni)
                queued[ni] = 1
              }
            }
          }
        }
      }

      queue = nextQueue
    }

    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.putImageData(imgData, sX, sY)
    ctx.restore()

    this.updatePixelsCache()
    this.pushHistory()
    this.eraserPaths = []
    wx.showToast({ title: '修复完成', icon: 'success', duration: 1000 })
  },

  // ============ 通用 ============

  updatePixelsCache() {
    const ctx = this.ctx
    const canvas = this.canvas
    if (!ctx || !canvas) return
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    this.originalPixels = ctx.getImageData(0, 0, canvas.width, canvas.height)
    ctx.restore()
  },

  pushHistory() {
    const ctx = this.ctx
    const canvas = this.canvas
    if (!ctx || !canvas) return
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    const snapshot = ctx.getImageData(0, 0, canvas.width, canvas.height)
    ctx.restore()

    this.historyStack.push({
      pixels: snapshot,
      width: this.data.canvasWidth,
      height: this.data.canvasHeight,
      canvasPhysW: canvas.width,
      canvasPhysH: canvas.height
    })

    if (this.historyStack.length > this.maxHistory) {
      this.historyStack.shift()
    }

    this.setData({ canUndo: this.historyStack.length > 1 })
  },

  undo() {
    if (this.historyStack.length <= 1) return

    this.historyStack.pop()

    const state = this.historyStack[this.historyStack.length - 1]
    const ctx = this.ctx
    const canvas = this.canvas
    if (!ctx || !canvas || !state) return

    const dpr = wx.getSystemInfoSync().pixelRatio
    this.setData({ canvasWidth: state.width, canvasHeight: state.height })

    canvas.width = state.canvasPhysW
    canvas.height = state.canvasPhysH
    ctx.scale(dpr, dpr)

    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.putImageData(state.pixels, 0, 0)
    ctx.restore()

    this.updatePixelsCache()
    this.setData({ canUndo: this.historyStack.length > 1, activeText: null })
    wx.showToast({ title: '已撤回', icon: 'success', duration: 800 })
  },

  resetImage() {
    const ctx = this.ctx
    const canvas = this.canvas
    if (!ctx || !canvas) return

    this._activeTextData = null
    this._textSnapshot = null
    this._textDragging = false
    this.setData({ currentTool: 'filter', currentFilter: 'none', activeText: null })
    this.eraserPaths = []
    this.isDrawing = false

    if (this.initialPixels) {
      const dpr = wx.getSystemInfoSync().pixelRatio
      const initW = this.initialPixels.width / dpr
      const initH = this.initialPixels.height / dpr

      this.setData({ canvasWidth: initW, canvasHeight: initH })
      canvas.width = this.initialPixels.width
      canvas.height = this.initialPixels.height
      ctx.scale(dpr, dpr)

      ctx.save()
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.putImageData(this.initialPixels, 0, 0)
      ctx.restore()

      this.updatePixelsCache()
      this.historyStack = []
      this.pushHistory()
    }
  },

  saveImage() {
    if (this._activeTextData) {
      this.confirmText()
    }
    wx.canvasToTempFilePath({
      canvas: this.canvas,
      destWidth: this.imgNaturalWidth,
      destHeight: this.imgNaturalHeight,
      success: (res) => {
        wx.saveImageToPhotosAlbum({
          filePath: res.tempFilePath,
          success: () => { wx.showToast({ title: '保存成功', icon: 'success' }) },
          fail: (err) => {
            if (err.errMsg.indexOf('auth deny') !== -1 || err.errMsg.indexOf('authorize') !== -1) {
              wx.showModal({
                title: '提示',
                content: '需要您授权保存图片到相册',
                confirmText: '去授权',
                success: (res) => {
                  if (res.confirm) wx.openSetting()
                }
              })
            } else {
              wx.showToast({ title: '保存失败', icon: 'none' })
            }
          }
        })
      }
    })
  },

  shareImage() {
    if (this._activeTextData) {
      this.confirmText()
    }
    wx.canvasToTempFilePath({
      canvas: this.canvas,
      destWidth: this.imgNaturalWidth,
      destHeight: this.imgNaturalHeight,
      success: (res) => {
        this._shareImagePath = res.tempFilePath
        wx.showActionSheet({
          itemList: ['分享给好友', '保存并分享到朋友圈'],
          success: (actionRes) => {
            if (actionRes.tapIndex === 0) {
              wx.showToast({ title: '请点击右上角转发分享', icon: 'none', duration: 2000 })
            } else if (actionRes.tapIndex === 1) {
              wx.saveImageToPhotosAlbum({
                filePath: res.tempFilePath,
                success: () => {
                  wx.showModal({
                    title: '已保存到相册',
                    content: '图片已保存，可去朋友圈发布',
                    showCancel: false
                  })
                },
                fail: (err) => {
                  if (err.errMsg.indexOf('auth deny') !== -1 || err.errMsg.indexOf('authorize') !== -1) {
                    wx.showModal({
                      title: '提示',
                      content: '需要您授权保存图片到相册',
                      confirmText: '去授权',
                      success: (modalRes) => {
                        if (modalRes.confirm) wx.openSetting()
                      }
                    })
                  } else {
                    wx.showToast({ title: '保存失败', icon: 'none' })
                  }
                }
              })
            }
          }
        })
      }
    })
  },

  onShareAppMessage() {
    return {
      title: '我用图片PS处理了一张图片',
      path: '/pages/index/index',
      imageUrl: this._shareImagePath || ''
    }
  },

  onShareTimeline() {
    return {
      title: '图片PS - 图片编辑工具',
      imageUrl: this._shareImagePath || ''
    }
  }
})
