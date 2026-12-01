import './style.css'
import { audibleTime, demo, synthesize } from './audio.ts'
import { sleeve } from './art.ts'
import { INPUT_GRACE, Judge, WINDOW, type Judgement } from './judge.ts'
import { inputTimestamp, Keyboard, KEYS } from './keyboard.ts'
import { paint, type LaneFeedback } from './stage.ts'
import type { Difficulty, Level, Song } from './types.ts'

const el = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T
const fmt = (s: number) =>
  Math.floor(Math.max(0, s) / 60) +
  ':' +
  String(Math.floor(Math.max(0, s)) % 60).padStart(2, '0')
const text = (id: string, s: string) => {
  if (el(id).textContent !== s) el(id).textContent = s
}
const modal = el<HTMLDialogElement>('modal'),
  body = el('modalBody'),
  canvas = el<HTMLCanvasElement>('stage')
const demoCover = sleeve()
const keyboard = new Keyboard()
const flashes = new Map<number, LaneFeedback>()
const cues = KEYS.map((_, lane) => {
  const cue = document.createElement('span')
  cue.className = 'cue'
  cue.style.gridColumn = String(lane + 1)
  cue.hidden = true
  el('judgements').append(cue)
  return cue
})
const feedbackLabels = {
  perfect: 'Perfecto',
  good: 'Bien',
  ok: 'Justo',
  wrong: 'Error',
  miss: 'Perdida',
}
const src = (s: Song, kind: string) => '/api/songs/' + s.id + '/' + kind
const cover = (s: Song) =>
  s.id === 'demo' ? demoCover : s.cover ? src(s, 'cover') : ''
const defaults = {
  offset: 0,
  blur: 12,
  shade: 78,
  dynamic: true,
  fx: !matchMedia('(prefers-reduced-motion: reduce)').matches,
}
let prefs = { ...defaults }
try {
  Object.assign(
    prefs,
    JSON.parse(localStorage.getItem('pulso-settings') || '{}'),
  )
} catch {
  /* storage is optional */
}
let level: Level = demo,
  difficulty: Difficulty = 'normal',
  ctx: AudioContext | undefined,
  source: AudioBufferSourceNode | undefined
let session: Judge | null = null,
  start = 0,
  pausedTime = 0,
  token = 0,
  busy = false,
  paused = false
let audioCache: { id: string; buffer: AudioBuffer } | undefined
let frame = 0

function button(label: string, handler: () => void, cls = 'action') {
  const b = document.createElement('button')
  b.textContent = label
  b.className = cls
  b.onclick = handler
  return b
}
function dialog(title: string) {
  body.replaceChildren()
  el('close').hidden = false
  text('modalTitle', title)
  if (!modal.open) modal.showModal()
}
function detail(label: string, value: string) {
  const row = document.createElement('div'),
    b = document.createElement('b')
  row.className = 'detail'
  row.append(label, b)
  b.textContent = value
  body.append(row)
}
function para(value: string) {
  const p = document.createElement('p')
  p.textContent = value
  body.append(p)
}
function busyUI(value: boolean) {
  busy = value
  const playable = level.charts[difficulty].length > 0
  el<HTMLButtonElement>('play').disabled = value || !playable
  for (const id of ['library', 'settings', 'import'])
    el<HTMLButtonElement>(id).disabled = value || !!session
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-d]'))
    b.disabled = value || !!session
}
function playbackState(mode: 'ready' | 'playing' | 'paused') {
  const ready = mode === 'ready'
  const playable = level.charts[difficulty].length > 0
  el('state').dataset.mode = mode
  text(
    'state',
    ready ? 'EN ESPERA' : mode === 'playing' ? 'EN JUEGO' : 'EN PAUSA',
  )
  text(
    'playText',
    ready ? (playable ? 'Jugar' : 'Sin notas en este nivel') : 'Pausar',
  )
  text('playIcon', ready ? (playable ? '▶' : '') : 'Ⅱ')
}
function applyBackground() {
  const image = cover(level.song),
    bg = el('back')
  bg.style.backgroundImage =
    prefs.dynamic && image ? 'url("' + image + '")' : 'none'
  bg.style.filter =
    'blur(' + prefs.blur + 'px) brightness(' + (100 - prefs.shade) + '%)'
  modal.style.setProperty(
    '--art',
    prefs.dynamic && image ? 'url("' + image + '")' : 'none',
  )
  modal.style.setProperty('--blur', prefs.blur + 'px')
  modal.style.setProperty('--brightness', 100 - prefs.shade + '%')
  el('cover').style.backgroundImage = image
    ? 'url("' + image + '")'
    : 'linear-gradient(130deg,#333a3d,#181d21)'
}
function selection() {
  const s = level.song
  text('songTitle', s.title)
  text('artist', s.artist)
  text('length', fmt(s.duration))
  el('tags').replaceChildren(
    ...[
      (s.bpm ? Math.round(s.bpm) : '—') + ' BPM',
      fmt(s.duration),
      level.charts[difficulty].length + ' notas',
    ].map((v) => {
      const t = document.createElement('span')
      t.textContent = v
      return t
    }),
  )
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-d]')) {
    const active = b.dataset.d === difficulty
    b.classList.toggle('chosen', active)
    b.setAttribute('aria-pressed', String(active))
  }
  applyBackground()
  playbackState('ready')
  busyUI(busy)
  draw()
}
function songTime(at?: number) {
  return ctx ? audibleTime(ctx, at) - start : 0
}
function feedback(result: Judgement) {
  flashes.set(result.lane, { result, at: performance.now() })
  const cue = cues[result.lane]
  cue.getAnimations().forEach((a) => a.cancel())
  cue.textContent = feedbackLabels[result.kind]
  cue.dataset.kind = result.kind
  cue.hidden = false
  const frames: Keyframe[] = prefs.fx
    ? [
        { opacity: 1, transform: 'translateY(3px)' },
        { opacity: 1, transform: 'translateY(0)', offset: 0.55 },
        { opacity: 0, transform: 'translateY(-2px)' },
      ]
    : [{ opacity: 1 }, { opacity: 1 }]
  cue.animate(frames, { duration: 340, easing: 'ease-out' }).onfinish = () => {
    cue.hidden = true
  }
}
function clearFeedback() {
  keyboard.clear()
  flashes.clear()
  for (const cue of cues) {
    cue.getAnimations().forEach((a) => a.cancel())
    cue.hidden = true
  }
}
function draw() {
  cancelAnimationFrame(frame)
  const elapsed = session ? (paused ? pausedTime : songTime()) : 0
  const t = elapsed - prefs.offset / 1000
  const notes = level.charts[difficulty]
  if (session && !paused) {
    session.advanceFrame(t)
    if (
      elapsed >= (source?.buffer?.duration ?? level.song.duration) &&
      session.cursor === notes.length && session.holds.size === 0
    ) {
      finish()
      return
    }
  }
  const frameTime = performance.now()
  paint(
    canvas,
    session ? t : (notes[0]?.time || 0) - 0.18,
    notes,
    session,
    keyboard.held,
    prefs.fx,
    prefs.dynamic ? level.song.palette : demo.song.palette,
    flashes,
    frameTime,
  )
  text('score', String(session?.points ?? 0).padStart(6, '0'))
  text('combo', (session?.combo ?? 0) + '×')
  text(
    'accuracy',
    session?.accuracy != null ? session.accuracy.toFixed(1) + '%' : '—',
  )
  text('miss', String((session?.misses ?? 0) + (session?.ghosts ?? 0)))
  text('elapsed', fmt(Math.min(level.song.duration, elapsed)))
  el<HTMLProgressElement>('progress').value = Math.min(
    1,
    Math.max(0, elapsed / level.song.duration),
  )
  if (session && !paused) frame = requestAnimationFrame(draw)
}
function reset() {
  token++
  session = null
  paused = false
  clearFeedback()
  if (source) {
    source.stop()
    source.disconnect()
    source = undefined
  }
  playbackState('ready')
  busyUI(false)
  draw()
}
function finish() {
  const result = session!
  reset()
  dialog('Resultado')
  para(
    level.song.title +
      ' · ' +
      { easy: 'Fácil', normal: 'Normal', hard: 'Difícil' }[difficulty],
  )
  detail('Puntuación', String(result.points))
  detail('Precisión', (result.accuracy ?? 0).toFixed(1) + ' %')
  detail('Mejor combo', result.best + '×')
  detail('Notas acertadas', result.hits + ' / ' + result.notes.length)
  detail('Notas perdidas', String(result.misses))
  detail('Teclas incorrectas', String(result.ghosts))
  body.append(
    button(
      'Volver a jugar',
      () => {
        modal.close()
        void play()
      },
      'primary',
    ),
  )
}
async function play() {
  if (busy) return
  if (session) {
    await pause()
    return
  }
  if (!level.charts[difficulty].length) {
    text(
      'message',
      'Sin ataques suficientes en esta dificultad. Prueba otra canción o dificultad.',
    )
    return
  }
  const id = ++token
  busyUI(true)
  text('message', '')
  text('playText', 'Preparando…')
  try {
    ctx ??= new AudioContext({ latencyHint: 'interactive' })
    await ctx.resume()
    if (audioCache?.id !== level.song.id) {
      let buffer
      if (level.song.id === 'demo') buffer = synthesize(ctx)
      else {
        const r = await fetch(src(level.song, 'audio'))
        if (!r.ok) throw Error('No se pudo abrir el MP3 local.')
        buffer = await ctx.decodeAudioData(await r.arrayBuffer())
      }
      audioCache = { id: level.song.id, buffer }
    }
    if (id !== token) return
    session = new Judge(level.charts[difficulty], feedback)
    source = ctx.createBufferSource()
    source.buffer = audioCache.buffer
    source.connect(ctx.destination)
    start = ctx.currentTime + 1.6
    source.start(start)
    clearFeedback()
    playbackState('playing')
    draw()
    if (document.hidden) await pause()
  } catch (e) {
    reset()
    text('message', errorText(e))
  } finally {
    busyUI(false)
  }
}
async function pause() {
  if (!session || paused || !ctx) return
  pausedTime = songTime()
  paused = true
  clearFeedback()
  draw()
  await ctx.suspend()
  pausedTime = songTime()
  playbackState('paused')
  dialog('Partida en pausa')
  const resume = button('Continuar', resumePause, 'primary')
  if (session.holds.size) {
    const keys = [...session.holds.keys()].map(lane => KEYS[lane]).join(' y ')
    para('La nota sostenida está en pausa. Vuelve a pulsar su tecla para continuar.')
    resume.textContent = 'Mantén ' + keys
    resume.disabled = true
    el('close').hidden = true
  }
  body.append(
    resume,
    button('Volver a la sala', () => {
      reset()
      modal.close()
    }),
  )
}
function resumePause() {
  if (session && [...session.holds.keys()].every(lane => keyboard.held.has(lane))) modal.close()
}
modal.addEventListener('cancel', (e) => {
  if (paused) {
    e.preventDefault()
    resumePause()
  }
})
modal.addEventListener('close', async () => {
  if (paused && ctx && session) {
    await ctx.resume()
    paused = false
    playbackState('playing')
    draw()
  }
})
function settings() {
  if (session) {
    void pause()
    return
  }
  dialog('Ajustes')
  const persist = () => {
    try {
      localStorage.setItem('pulso-settings', JSON.stringify(prefs))
    } catch {}
    applyBackground()
    draw()
  }
  function slider(
    key: 'offset' | 'blur' | 'shade',
    label: string,
    min: number,
    max: number,
    unit: string,
  ) {
    const l = document.createElement('label'),
      i = document.createElement('input'),
      v = document.createElement('output')
    i.type = 'range'
    i.id = 'setting-' + key
    l.htmlFor = i.id
    v.htmlFor.add(i.id)
    i.min = String(min)
    i.max = String(max)
    i.value = String(prefs[key])
    i.setAttribute('aria-label', label)
    v.textContent = i.value + ' ' + unit
    i.setAttribute('aria-valuetext', v.textContent)
    l.append(label, v)
    body.append(l, i)
    i.oninput = () => {
      prefs[key] = +i.value
      v.textContent = i.value + ' ' + unit
      i.setAttribute('aria-valuetext', v.textContent)
      persist()
    }
  }
  slider('offset', 'Desfase de entrada', -300, 300, 'ms')
  para(
    'Prueba Fase Cero. Si oyes el golpe después de que la nota llegue a la línea, aumenta el desfase.',
  )
  slider('blur', 'Desenfoque del fondo', 0, 30, 'px')
  slider('shade', 'Oscurecimiento', 35, 95, '%')
  for (const [key, label] of [
    ['dynamic', 'Fondo y paleta de la portada'],
    ['fx', 'Destellos y brillo de notas'],
  ] as const) {
    const l = document.createElement('label'),
      i = document.createElement('input')
    i.type = 'checkbox'
    i.checked = prefs[key]
    l.append(label, i)
    body.append(l)
    i.onchange = () => {
      prefs[key] = i.checked
      persist()
    }
  }
}
function errorText(e: unknown) {
  return e instanceof Error ? e.message : 'No se pudo completar la operación.'
}
async function library() {
  if (session) {
    void pause()
    return
  }
  dialog('Biblioteca')
  const controller = new AbortController()
  const options = { signal: controller.signal }
  const current = () => modal.open && !controller.signal.aborted
  let selecting = false
  const loading = document.createElement('p')
  loading.role = 'status'
  loading.textContent = 'Cargando canciones…'
  body.append(loading)
  el('library').classList.add('active')
  el('room').classList.remove('active')
  modal.addEventListener(
    'close',
    () => {
      controller.abort()
      el('library').classList.remove('active')
      el('room').classList.add('active')
    },
    { once: true },
  )
  function entry(s: Song) {
    const b = button(
      '',
      async () => {
        if (selecting || !current()) return
        selecting = true
        loading.hidden = false
        loading.textContent = 'Abriendo pista…'
        for (const row of body.querySelectorAll('button')) row.disabled = true
        try {
          let next = demo
          if (s.id !== 'demo') {
            const r = await fetch(src(s, 'level'), options)
            if (!r.ok) throw Error('No se pudo abrir el nivel.')
            next = await r.json()
          }
          if (!current()) return
          level = next
          selection()
          text('message', '')
          modal.close()
        } catch (e) {
          if (current()) {
            loading.textContent = errorText(e)
            selecting = false
            for (const row of body.querySelectorAll('button'))
              row.disabled = false
          }
        }
      },
      'entry',
    )
    b.setAttribute('aria-current', String(s.id === level.song.id))
    const art = cover(s),
      info = document.createElement('span'),
      sub = document.createElement('small')
    if (art) {
      const i = document.createElement('img')
      i.src = art
      i.alt = ''
      b.append(i)
    } else {
      const tile = document.createElement('span')
      tile.className = 'tile'
      b.append(tile)
    }
    info.textContent = s.title
    sub.textContent = [s.artist, s.album, fmt(s.duration)]
      .filter(Boolean)
      .join(' · ')
    info.append(sub)
    b.append(info)
    body.append(b)
  }
  entry(demo.song)
  try {
    const r = await fetch('/api/songs', options)
    if (!r.ok) throw Error()
    const list: Song[] = await r.json()
    if (current() && !selecting) {
      loading.hidden = true
      list.forEach(entry)
    }
  } catch {
    if (current() && !selecting)
      loading.textContent =
        'Inicia el servidor local para ver tus MP3 importados.'
  }
}
async function importFile(file: File) {
  if (file.size > 96 * 1024 ** 2) {
    text('message', 'El límite es de 96 MiB por canción.')
    return
  }
  busyUI(true)
  text(
    'message',
    'Analizando en este equipo. La primera importación puede tardar varios minutos…',
  )
  try {
    const r = await fetch('/api/import?name=' + encodeURIComponent(file.name), {
      method: 'POST',
      headers: { 'Content-Type': 'audio/mpeg' },
      body: file,
    })
    if (!r.ok) {
      const err = await r.json().catch(() => ({}))
      throw Error(
        err.detail || 'Comprueba que el servidor FastAPI está en ejecución.',
      )
    }
    const data = await r.json()
    level = data
    audioCache = undefined
    selection()
    text(
      'message',
      data.cached
        ? 'Nivel recuperado de la caché.'
        : 'Análisis completado. Nivel guardado.',
    )
  } catch (e) {
    text('message', 'Error de importación. ' + errorText(e))
  } finally {
    busyUI(false)
  }
}
el('play').onclick = () => void play()
el('import').onclick = () => {
  if (session) {
    void pause()
    return
  }
  el('file').click()
}
el<HTMLInputElement>('file').onchange = (e) => {
  const i = e.target as HTMLInputElement
  if (i.files?.[0]) void importFile(i.files[0])
  i.value = ''
}
el('close').onclick = () => paused ? resumePause() : modal.close()
el('settings').onclick = settings
el('library').onclick = () => void library()
el('room').onclick = () => {
  if (modal.open) modal.close()
}
el('difficulties').onclick = (e) => {
  const d = (e.target as HTMLElement).dataset.d as Difficulty
  if (d && !session && !busy) {
    difficulty = d
    text('message', '')
    selection()
  }
}
window.addEventListener('keydown', (e) => {
  if (paused && modal.open && session?.holds.size) {
    const input = keyboard.press(e)
    if (input) {
      e.preventDefault()
      if (!input.repeated) resumePause()
    }
    return
  }
  if (modal.open || !session || paused) return
  if (e.key === 'Escape' || e.code === 'Escape') {
    e.preventDefault()
    void pause()
    return
  }
  const input = keyboard.press(e)
  if (!input) return
  e.preventDefault()
  if (input.repeated) return
  const t = songTime(inputTimestamp(e.timeStamp)) - prefs.offset / 1000
  if (t >= -WINDOW) session.press(input.lane, t)
})
window.addEventListener('keyup', (e) => {
  const lane = keyboard.release(e)
  if (session && lane !== null && !modal.open) {
    const at = paused ? pausedTime : songTime(inputTimestamp(e.timeStamp))
    session.release(lane, at - prefs.offset / 1000)
  }
})
window.addEventListener('blur', () => {
  keyboard.clear()
  if (session) void pause()
})
document.addEventListener('visibilitychange', () => {
  if (document.hidden && session) void pause()
})
new ResizeObserver(draw).observe(canvas)
selection()
