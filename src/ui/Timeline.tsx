import {clamp, Lifecycle, Nullable} from "@opendaw/lib-std"
import {Events} from "@opendaw/lib-dom"
import {createElement} from "@opendaw/lib-jsx"
import {FrameRates, Key, Preset, Presets} from "@/animation"
import {ChannelGroups, channelLabel, NumberKey, OverlayCount, overlayKey} from "@/params"
import {Motion, Motions, Studio, TitlePresets, Transitions} from "@/studio"
import {Actions} from "@/ui/actions"
import {Icon} from "@/ui/icons"
import {setOn} from "@/ui/state"
import {Reveal} from "@/ui/reveal"
import {confirmAction} from "@/ui/confirm"
import {Workspace} from "@/ui/workspace"
import {ThemeChanged} from "@/theme"

type Construct = { lifecycle: Lifecycle, studio: Studio }

type Row =
    | { kind: "summary" }
    | { kind: "audio" }
    | { kind: "picture" }
    | { kind: "layer", index: number }
    | { kind: "group", name: string, channels: ReadonlyArray<NumberKey> }
    | { kind: "channel", channel: NumberKey, label: string, color: string }

type Drag =
    | { kind: "scrub" }
    | { kind: "range", edge: "start" | "end" }
    | { kind: "pan", x: number, start: number, end: number }
    | { kind: "box", x: number, y: number, x2: number, y2: number, add: boolean }
    | { kind: "move", x: number, y: number, originals: Map<number, Original>, modal: boolean }
    | { kind: "scale", x: number, originals: Map<number, Original>, modal: boolean }
    | { kind: "handle", channel: NumberKey, key: Key, side: "left" | "right" }
    | { kind: "audio", part: "slide" | "in" | "out" | "fadeIn" | "fadeOut", x: number, offset: number, trimIn: number, trimEnd: number, fadeIn: number, fadeOut: number }
    | { kind: "clip", part: "slide" | "in" | "out", x: number, originals: Map<number, number> }

type Original = { channel: NumberKey, time: number, value: number }

const Gutter = 176
// room left of time 0, so keys there are whole diamonds and easy to click
const Inset = 8
// the mute button on the music clip, at its lower left
const MuteWidth = 22
const MuteHeight = 18
const Ruler = 26
const RowHeight = 22
// the music gets a lane of its own, tall enough to see the waveform and grab its trims and fades
const AudioHeight = 40
const ClipHeight = 28
// the page's colour tokens, read once the stylesheet is in and again when the theme changes, so the canvas matches the
// rest of the interface. Curve colours stay clear of the key states (green animated, yellow keyed, orange changed) and
// selected keys take an editor blue, apart from plain keys and the key-state colours.
const TokenNames = ["ink", "faint", "accent", "accent-ink", "tl-bg", "tl-row", "tl-row-alt", "tl-lane", "tl-group", "tl-lane-line",
    "tl-outside", "tl-marker-line", "tl-grid", "tl-end", "tl-head", "tl-head-gutter", "tl-divider", "tl-hover", "tl-hold",
    "tl-group-key", "tl-quiet", "tl-handle", "tl-loop", "tl-selected", "tl-beat", "tl-wave", "tl-wave-muted", "tl-picture",
    "tl-picture-bg", "tl-audio", "tl-audio-bg", "tl-audio-muted-bg", "tl-muted", "tl-mute-button", "tl-speaker",
    "tl-speaker-muted", "tl-clip", "tl-clip-ink", "tl-clip-dim"] as const
type TimelineTheme = Readonly<Record<typeof TokenNames[number], string> & { keyedWash: string, curves: ReadonlyArray<string> }>
let themeCache: TimelineTheme | null = null
const theme = (): TimelineTheme => themeCache ??= (() => {
    const style = getComputedStyle(document.documentElement)
    const token = (name: string) => style.getPropertyValue(`--${name}`).trim() || "#808080"
    const values = Object.fromEntries(TokenNames.map(name => [name, token(name)])) as Record<typeof TokenNames[number], string>
    return {...values, keyedWash: `${token("key-keyed")}1a`, curves: token("tl-curves").split(/\s+/)}
})()
const StorageKey = "fakeShotsEditorHeight"

const isTyping = (target: EventTarget | null): boolean =>
    target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement ||
    (target instanceof HTMLInputElement && !["range", "checkbox", "color", "file", "button"].includes(target.type))

/**
 * Dope sheet and graph editor in one canvas, with the channel list in its left gutter.
 * The shortcuts follow Blender: I keys all, G grabs, S scales, T sets the interpolation,
 * J K L shuttle, arrows step frames, up and down jump between keys, D switches the editor.
 */
export const Timeline = ({lifecycle, studio}: Construct) => {
    const {animation} = studio
    let mode: "dope" | "graph" = "dope"
    let frames = false
    let normalize = true
    let viewStart = 0
    let viewEnd = animation.duration
    // a new length (typed, fitted to music or set by a workflow) shows the whole timeline again
    let shownDuration = animation.duration
    let scroll = 0
    let drag: Nullable<Drag> = null
    let mouse = {x: 0, y: 0}
    // where the button went down, whether it has since moved past a small threshold, and the keys a plain click narrows to
    let press: { x: number, y: number, moved: boolean, narrow: Nullable<Array<Key>> } = {x: 0, y: 0, moved: false, narrow: null}
    let hoverRow = -1
    let clipboard: ReturnType<typeof animation.copy> = []
    const selection = new Set<number>()
    const shown = new Set<NumberKey>()
    const collapsed = new Set<string>()

    // --- toolbar

    const button = (label: string, title: string, action: () => void, className = "") =>
        <button className={className} title={title} onclick={action}>{label}</button> as HTMLButtonElement
    const iconButton = (icon: string, title: string, action: () => void, className = "icon") => {
        const element: HTMLButtonElement = (
            <button className={className} title={title} aria-label={title.replace(/ \(.*\)$/, "")} onclick={action}>
                <Icon name={icon} size={16}/><span className="speed"/>
            </button>
        )
        return element
    }
    const toStart = iconButton("to-start", "Jump to the start of the range (Shift + Left)", () => animation.time = animation.start)
    const back = iconButton("rewind", "Play backwards, again for faster (J)", () => studio.shuttle(-1))
    const play: HTMLButtonElement = <button className="play" aria-label="Play" title="Play or stop (Space)" onclick={() => studio.togglePlay()}/>
    const forward = iconButton("forward", "Play forwards, again for faster (L)", () => studio.shuttle(1))
    const toEnd = iconButton("to-end", "Jump to the end of the range (Shift + Right)", () => animation.time = animation.end)
    const time: HTMLButtonElement = (
        <button className="time quiet" title="Timecode or frame number" onclick={() => {
            frames = !frames
            update()
        }}/>
    )
    const meterFill: HTMLElement = <span className="meter-fill"/>
    const meterPeak: HTMLElement = <span className="meter-peak"/>
    const meter: HTMLElement = <span className="meter" title="Music level">{meterFill}{meterPeak}</span>
    let meterLevel = 0, meterHold = 0, meterHoldTime = 0
    const meterTimer = setInterval(() => {
        const level = studio.meterLevel()
        meterLevel = Math.max(level, meterLevel * 0.86)
        const now = performance.now()
        if (level >= meterHold || now - meterHoldTime > 900) {
            meterHold = level
            meterHoldTime = now
        }
        // -48 dB to 0 dB across the meter
        const toWidth = (value: number) => value <= 0 ? 0 : Math.max(0, Math.min(1, 1 + 20 * Math.log10(value) / 48))
        meterFill.style.width = `${(toWidth(meterLevel) * 100).toFixed(1)}%`
        meterPeak.style.left = `${(toWidth(meterHold) * 100).toFixed(1)}%`
        meterPeak.classList.toggle("clip", meterHold >= 0.99)
        meter.hidden = studio.audio === null
    }, 33)
    lifecycle.own({terminate: () => clearInterval(meterTimer)})
    const duration: HTMLInputElement = (
        <input type="number" min="0.5" max="120" step="0.5" aria-label="Length in seconds"
               onchange={() => {
                   animation.duration = duration.valueAsNumber
                   frameAll()
               }}/>
    )
    const fps: HTMLSelectElement = (
        <select aria-label="Frames per second" onchange={() => animation.fps = Number(fps.value)}>
            {FrameRates.map(rate => <option value={String(rate)}>{`${rate} fps`}</option>)}
        </select>
    )
    // icon buttons keep the bar on one row; the names are in the tooltips and the command palette
    const loop = iconButton("loop", "Loop playback inside the range", () => studio.loop = !studio.loop, "icon toggle")
    const record = iconButton("record", "Auto-key: every change keys the numbers it touches at the playhead", () => studio.autoKey = !studio.autoKey, "icon toggle record")
    const keyAll = iconButton("key-all", "Key the animated and changed settings at the playhead (I)", () => studio.keyAll())
    const interpolation: HTMLSelectElement = (
        <select aria-label="Interpolation" title="How the selected keys move to the next ones (T)" onchange={() => {
            if (interpolation.value !== "") {
                animation.applyPreset(selection, interpolation.value as Preset)
            }
            interpolation.value = ""
        }}>
            <option value="">Interpolation</option>
            {Presets.map(([preset, label]) => <option value={preset}>{label}</option>)}
        </select>
    )
    const motion: HTMLSelectElement = (
        <select className="moves" aria-label="Moves" title="Camera moves from the playhead to the end of the range, transitions at the playhead" onchange={() => {
            if (motion.value !== "") {studio.applyMotion(motion.value as Motion)}
            motion.value = ""
        }}>
            <option value="">Moves</option>
            <optgroup label="Camera">{Motions.map(([kind, label]) => <option value={kind}>{label}</option>)}</optgroup>
            <optgroup label="Transitions at the playhead">{Transitions.map(([kind, label]) => <option value={kind}>{label}</option>)}</optgroup>
        </select>
    )
    const remove = button("Delete", "Delete the selected keys (Delete or X)", () => deleteSelected(), "quiet")
    const snap = button("Snap to beats", "Keys and the playhead snap to the beats of the music", () => studio.snapBeats = !studio.snapBeats, "toggle")
    const dope = button("Dope sheet", "Keys of every channel over time (D)", () => setMode("dope"), "segment")
    const graph = button("Graph", "Curves and handles of the shown channels (D)", () => setMode("graph"), "segment")
    const undo = iconButton("undo", "Undo (Ctrl + Z)", () => studio.undo())
    const redo = iconButton("redo", "Redo (Ctrl + Shift + Z)", () => studio.redo())
    // the selected key, typed exactly
    const inspectorLabel: HTMLElement = <span className="inspector-label"/>
    const keyTime: HTMLInputElement = (
        <input type="number" step="1" aria-label="Key time" title="Time of the selected key, in frames or seconds" onchange={() => {
            const ref = selectedRef()
            if (ref === null || !Number.isFinite(keyTime.valueAsNumber)) {return}
            const seconds = frames ? keyTime.valueAsNumber / animation.fps : keyTime.valueAsNumber
            animation.transform(new Map([[ref.key.id, {time: seconds}]]))
            animation.settle(new Set([ref.key.id]))
        }}/>
    )
    const keyValue: HTMLInputElement = (
        <input type="number" step="any" aria-label="Key value" title="Value of the selected key" onchange={() => {
            const ref = selectedRef()
            if (ref === null || !Number.isFinite(keyValue.valueAsNumber)) {return}
            animation.transform(new Map([[ref.key.id, {value: keyValue.valueAsNumber}]]))
        }}/>
    )
    const inspector: HTMLElement = (
        <div className="inspector">{inspectorLabel}
            <label>{frames ? "Frame" : "Time"}{keyTime}</label>
            <label>Value{keyValue}</label>
        </div>
    )
    const selectedRef = () => {
        if (selection.size !== 1) {return null}
        const [id] = selection
        return animation.allKeys().find(({key}) => key.id === id) ?? null
    }
    const help: HTMLElement = (
        <div className="help">
            <h3>Shortcuts</h3>
            <dl>
                <dt>Space</dt><dd>Play or stop</dd>
                <dt>J K L</dt><dd>Backwards, stop, forwards (again for faster)</dd>
                <dt>← →</dt><dd>One frame, with Shift to the range ends</dd>
                <dt>↑ ↓</dt><dd>Next or previous key or marker</dd>
                <dt>I</dt><dd>Key the animated and changed settings at the playhead</dd>
                <dt>M</dt><dd>Add or remove a marker at the playhead, ↑ ↓ jump to it</dd>
                <dt>[ ]</dt><dd>Set the in and out point of the range at the playhead</dd>
                <dt>Ctrl K</dt><dd>Command palette: every command, look and panel ("Show the tour" plays the tour again)</dd>
                <dt>Ctrl E</dt><dd>Render</dd>
                <dt>Ctrl S / O</dt><dd>Save or open a project</dd>
                <dt>F</dt><dd>Hide the interface, only the picture</dd>
                <dt>Alt 1 … 9</dt><dd>Switch inspector panels</dd>
                <dt>Shift G</dt><dd>Guides: thirds, safe areas</dd>
                <dt>◆</dt><dd>Next to a slider: key it, again to remove</dd>
                <dt>Click, Shift, drag</dt><dd>Select keys, add to the selection, box select</dd>
                <dt>G / S</dt><dd>Grab or scale the selected keys, click to confirm, Esc cancels</dd>
                <dt>T</dt><dd>Interpolation of the selected keys</dd>
                <dt>Delete / X</dt><dd>Delete the selected keys</dd>
                <dt>Ctrl C / V</dt><dd>Copy keys, paste at the playhead</dd>
                <dt>Ctrl A</dt><dd>Select all keys</dd>
                <dt>Ctrl Z / Shift Z</dt><dd>Undo, redo</dd>
                <dt>D</dt><dd>Dope sheet or graph</dd>
                <dt>N</dt><dd>Graph: normalized or real values</dd>
                <dt>Alt + drag</dt><dd>Graph: break a handle, dope sheet: pan</dd>
                <dt>Wheel</dt><dd>Scroll the rows, Ctrl or pinch zooms time around the pointer, Shift pans</dd>
                <dt>Home</dt><dd>Show everything</dd>
                <dt>Ruler</dt><dd>Click to scrub, drag the triangles to set the range, double-click to reset it</dd>
            </dl>
            <p>Click the editor first, so the keys there react.</p>
            <footer className="help-credit">
                <span><strong>Shotmesh</strong> by GUIMESH</span>
                <span>Built on <a href="https://github.com/andremichelle/fake-shots" target="_blank" rel="noopener">Fake Shots</a> by <a href="https://github.com/andremichelle" target="_blank" rel="noopener">André Michelle</a></span>
                <span>Open source, <a href="https://www.gnu.org/licenses/agpl-3.0.html" target="_blank" rel="noopener">AGPL-3.0</a> · <a href="https://github.com/bharatpsingh/shotmesh" target="_blank" rel="noopener">Source code</a></span>
            </footer>
        </div>
    )
    help.hidden = true
    const toggleHelp = () => {
        help.hidden = !help.hidden
        setOn(helpButton, !help.hidden)
    }
    const helpButton = iconButton("help", "Shortcuts (?)", () => toggleHelp())
    // --- canvas

    const canvas: HTMLCanvasElement = <canvas tabindex="0" aria-label="Dope sheet and graph editor"/>
    const view: HTMLElement = <div className="view">{canvas}</div>
    const context = canvas.getContext("2d")!
    const resize: HTMLElement = <div className="resize" title="Drag to resize the timeline, double-click to minimise it"/>
    // the timeline's size is yours: drag its top edge, or minimise it to just the bar
    const MinimizedKey = "shotmeshTimelineMinimized"
    const minimize: HTMLButtonElement = (
        <button className="icon minimize" aria-label="Minimise the timeline" title="Minimise the timeline (double-click its top edge)"
                onclick={() => setMinimized(!section.classList.contains("minimized"))}>
            <Icon name="chevron-down" size={14}/>
        </button>
    )
    const setMinimized = (value: boolean) => {
        section.classList.toggle("minimized", value)
        minimize.replaceChildren(<Icon name={value ? "chevron-up" : "chevron-down"} size={14}/>)
        minimize.setAttribute("aria-label", value ? "Show the timeline" : "Minimise the timeline")
        minimize.title = value ? "Show the timeline" : "Minimise the timeline (double-click its top edge)"
        try {localStorage.setItem(MinimizedKey, value ? "1" : "0")} catch (_) {/* optional */}
        requestAnimationFrame(() => window.dispatchEvent(new Event("resize")))
    }
    // the timeline can take almost the whole window: it only stops before it pushes its own toolbar off screen
    const maxEditor = () => {
        const chrome = section.isConnected && !section.classList.contains("minimized") ? section.offsetHeight - view.clientHeight : 100
        return Math.max(110, window.innerHeight - 52 - chrome - 40)
    }
    const setEditorHeight = (pixels: number) => {
        const next = clamp(Math.round(pixels), 110, maxEditor())
        section.style.setProperty("--editor-height", `${next}px`)
        try {localStorage.setItem(StorageKey, String(next))} catch (_) {/* optional */}
        requestAnimationFrame(() => window.dispatchEvent(new Event("resize")))
    }
    Workspace.register("timeline", {
        get: () => ({height: parseFloat(section.style.getPropertyValue("--editor-height")) || 200, minimized: section.classList.contains("minimized")}),
        set: state => {
            setMinimized(state.minimized === true)
            if (typeof state.height === "number") {setEditorHeight(state.height)}
        }
    })
    const section: HTMLElement = (
        <section className="timeline">
            {resize}
            {minimize}
            <div className="bar">
                <div className="group">{toStart}{back}{play}{forward}{toEnd}</div>
                <div className="timecode">{time}{meter}</div>
                <label className="length">Length{duration}s</label>
                {fps}{loop}
                <span className="gap"/>
                <div className="group">{record}{keyAll}{interpolation}{motion}{remove}{snap}</div>
                <span className="gap"/>
                <div className="segmented">{dope}{graph}</div>
                {inspector}
            </div>
            {view}
            {help}
        </section>
    )
    // a size kept from before is brought back inside the limit, so the picture never ends up tiny
    try {section.style.setProperty("--editor-height", `${clamp(Number(localStorage.getItem(StorageKey)) || 200, 110, maxEditor())}px`)} catch (_) {/* optional */}
    try {if (localStorage.getItem(MinimizedKey) === "1") {setMinimized(true)}} catch (_) {/* optional */}

    const width = () => canvas.clientWidth
    const height = () => canvas.clientHeight
    const plotWidth = () => Math.max(1, width() - Gutter - Inset - 12)
    const timeToX = (seconds: number) => Gutter + Inset + (seconds - viewStart) / (viewEnd - viewStart) * plotWidth()
    const xToTime = (x: number) => viewStart + (x - Gutter - Inset) / plotWidth() * (viewEnd - viewStart)
    const pixelsPerSecond = () => plotWidth() / (viewEnd - viewStart)
    /** SMPTE timecode, hours:minutes:seconds:frames, like every editor shows it */
    const clock = (seconds: number) => {
        if (frames) {return String(animation.frameOf(seconds)).padStart(4, "0")}
        const fps = animation.fps
        const total = animation.frameOf(seconds)
        const two = (value: number) => String(value).padStart(2, "0")
        const frame = total % fps, whole = Math.floor(total / fps)
        return `${two(Math.floor(whole / 3600))}:${two(Math.floor(whole / 60) % 60)}:${two(whole % 60)}:${two(frame)}`
    }

    const rows = (): Array<Row> => {
        const result: Array<Row> = [{kind: "summary"}]
        if (studio.media("plugin")?.isAnimated === true) {result.push({kind: "picture"})}
        if (studio.audio !== null) {result.push({kind: "audio"})}
        for (let index = OverlayCount - 1; index >= 0; index--) {
            if (studio.overlay(index).media !== null) {result.push({kind: "layer", index})}
        }
        let color = 0
        for (const {name, channels} of ChannelGroups) {
            const animated = channels.filter(([channel]) => animation.isAnimated(channel))
            if (animated.length === 0) {continue}
            result.push({kind: "group", name, channels: animated.map(([channel]) => channel)})
            for (const [channel, label] of animated) {
                const row: Row = {kind: "channel", channel, label, color: theme().curves[color++ % theme().curves.length]}
                if (!collapsed.has(name)) {result.push(row)}
            }
        }
        return result
    }
    const rowChannels = (row: Row): ReadonlyArray<NumberKey> =>
        row.kind === "summary" ? animation.animatedKeys : row.kind === "group" ? row.channels : row.kind === "channel" ? [row.channel] : []
    const heightOf = (row: Row | undefined): number => row?.kind === "audio" ? AudioHeight : row?.kind === "layer" ? ClipHeight : RowHeight
    const rowY = (index: number) => {
        const list = rows()
        let y = Ruler - scroll
        for (let i = 0; i < index; i++) {y += heightOf(list[i] ?? {kind: "summary"})}
        return y
    }
    const rowAt = (y: number) => {
        const list = rows()
        let top = Ruler - scroll
        for (let i = 0; i < list.length; i++) {
            const bottom = top + heightOf(list[i])
            if (y >= top && y < bottom) {return i}
            top = bottom
        }
        return list.length + Math.floor((y - top) / RowHeight)
    }
    const contentHeight = (list: ReadonlyArray<Row>) => list.reduce((sum, row) => sum + heightOf(row), 0)
    const colorOf = (channel: NumberKey): string => {
        const found = rows().find(row => row.kind === "channel" && row.channel === channel)
        return found?.kind === "channel" ? found.color : theme().ink
    }

    /** Keys of a row grouped by frame, for the diamonds of the dope sheet. */
    const rowFrames = (row: Row): Map<number, Array<Key>> => {
        const byFrame = new Map<number, Array<Key>>()
        for (const channel of rowChannels(row)) {
            for (const key of animation.keys(channel)) {
                const frame = animation.frameOf(key.time)
                const list = byFrame.get(frame) ?? []
                list.push(key)
                byFrame.set(frame, list)
            }
        }
        return byFrame
    }

    // --- graph mapping

    const graphChannels = (): ReadonlyArray<NumberKey> => {
        const animated = animation.animatedKeys
        const visible = animated.filter(channel => shown.has(channel))
        return visible.length > 0 ? visible : animated
    }
    const ranges = () => {
        const extent = (channel: NumberKey): [number, number] => {
            const values = animation.keys(channel).flatMap(key => [key.value, key.value + key.left.dv, key.value + key.right.dv])
            for (let step = 0; step <= 64; step++) {
                const value = animation.valueAt(channel, viewStart + (viewEnd - viewStart) * step / 64)
                if (value !== null) {values.push(value)}
            }
            let low = Math.min(...values), high = Math.max(...values)
            if (high - low < 1e-6) {
                low -= Math.max(0.5, Math.abs(low) * 0.1)
                high += Math.max(0.5, Math.abs(high) * 0.1)
            }
            return [low, high]
        }
        const map = new Map<NumberKey, [number, number]>()
        const channels = graphChannels()
        if (normalize) {
            channels.forEach(channel => map.set(channel, extent(channel)))
        } else {
            const all = channels.map(extent)
            const shared: [number, number] = [Math.min(...all.map(([low]) => low)), Math.max(...all.map(([, high]) => high))]
            channels.forEach(channel => map.set(channel, shared))
        }
        return map
    }
    let currentRanges = new Map<NumberKey, [number, number]>()
    const plotTop = () => Ruler + 14
    const plotHeight = () => Math.max(1, height() - Ruler - 28)
    const valueToY = (channel: NumberKey, value: number) => {
        const [low, high] = currentRanges.get(channel) ?? [0, 1]
        return plotTop() + (1 - (value - low) / (high - low)) * plotHeight()
    }
    const yToValue = (channel: NumberKey, y: number) => {
        const [low, high] = currentRanges.get(channel) ?? [0, 1]
        return low + (1 - (y - plotTop()) / plotHeight()) * (high - low)
    }

    // --- drawing

    let pending = false
    const redraw = () => {
        if (pending) {return}
        pending = true
        requestAnimationFrame(() => {
            pending = false
            draw()
        })
    }

    const diamond = (x: number, y: number, size: number, fill: string, stroke: string) => {
        context.beginPath()
        context.moveTo(x, y - size)
        context.lineTo(x + size, y)
        context.lineTo(x, y + size)
        context.lineTo(x - size, y)
        context.closePath()
        context.fillStyle = fill
        context.fill()
        context.strokeStyle = stroke
        context.lineWidth = 1
        context.stroke()
    }

    const draw = () => {
        const ratio = devicePixelRatio
        const w = width(), h = height()
        if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
            canvas.width = Math.round(w * ratio)
            canvas.height = Math.round(h * ratio)
        }
        context.setTransform(ratio, 0, 0, ratio, 0, 0)
        context.clearRect(0, 0, w, h)
        context.font = "12px Geist, \"Segoe UI Variable\", system-ui, sans-serif"
        context.textBaseline = "middle"
        const list = rows()
        const maxScroll = Math.max(0, contentHeight(list) - (h - Ruler))
        scroll = clamp(scroll, 0, maxScroll)
        // held still while keys or handles are dragged, or the value under the pointer runs away as the range grows
        currentRanges = mode === "graph" && drag?.kind !== "move" && drag?.kind !== "handle" ? ranges() : currentRanges

        // content background and range shading
        context.fillStyle = theme()["tl-bg"]
        context.fillRect(Gutter, Ruler, w - Gutter, h - Ruler)
        context.save()
        context.beginPath()
        context.rect(Gutter, Ruler, w - Gutter, h - Ruler)
        context.clip()
        if (mode === "dope") {
            list.forEach((row, index) => {
                const y = rowY(index)
                if (y + heightOf(row) < Ruler || y > h) {return}
                context.fillStyle = row.kind === "channel" ? (index % 2 === 0 ? theme()["tl-row"] : theme()["tl-row-alt"])
                    : row.kind === "audio" || row.kind === "layer" ? theme()["tl-lane"] : theme()["tl-group"]
                context.fillRect(Gutter, y, w - Gutter, heightOf(row))
                if (row.kind === "audio" || row.kind === "layer") {
                    // lanes are set apart by a hairline
                    context.fillStyle = theme()["tl-lane-line"]
                    context.fillRect(Gutter, y + heightOf(row) - 1, w - Gutter, 1)
                }
            })
        }
        drawGrid(h)
        // the dope sheet has the music in its own lane; the graph editor keeps it faintly behind the curves
        if (mode === "graph") {drawWaveform(h)}
        context.fillStyle = theme()["tl-outside"]
        const startX = timeToX(animation.start), endX = timeToX(animation.end)
        context.fillRect(Gutter, Ruler, Math.max(0, startX - Gutter), h - Ruler)
        context.fillRect(endX, Ruler, Math.max(0, w - endX), h - Ruler)
        if (mode === "dope") {drawDope(list, h)} else {drawGraph()}
        if (drag?.kind === "box") {
            context.fillStyle = theme().keyedWash
            context.strokeStyle = theme()["tl-selected"]
            const x = Math.min(drag.x, drag.x2), y = Math.min(drag.y, drag.y2)
            context.fillRect(x, y, Math.abs(drag.x2 - drag.x), Math.abs(drag.y2 - drag.y))
            context.strokeRect(x + 0.5, y + 0.5, Math.abs(drag.x2 - drag.x), Math.abs(drag.y2 - drag.y))
        }
        context.restore()

        drawGutter(list, h)
        drawRuler(w)
        context.strokeStyle = theme()["tl-marker-line"]
        context.setLineDash([2, 3])
        for (const marker of studio.markers) {
            const mx = Math.round(timeToX(marker)) + 0.5
            if (mx < Gutter || mx > w) {continue}
            context.beginPath()
            context.moveTo(mx, Ruler)
            context.lineTo(mx, h)
            context.stroke()
        }
        context.setLineDash([])
        // playhead
        const x = Math.round(timeToX(animation.time)) + 0.5
        if (x >= Gutter && x <= w) {
            context.strokeStyle = theme().accent
            context.lineWidth = 1.5
            context.beginPath()
            context.moveTo(x, Ruler - 4)
            context.lineTo(x, h)
            context.stroke()
            const label = frames ? String(animation.frameOf(animation.time)) : animation.time.toFixed(2)
            const labelWidth = context.measureText(label).width + 10
            context.fillStyle = theme().accent
            context.beginPath()
            context.rect(x - labelWidth / 2, 3, labelWidth, 18)
            context.fill()
            context.fillStyle = theme()["accent-ink"]
            context.textAlign = "center"
            context.fillText(label, x, 12.5)
            context.textAlign = "left"
        }
        if (drag?.kind === "move" || drag?.kind === "scale") {
            context.fillStyle = theme().ink
            context.fillText(drag.kind === "move"
                ? "Move: click or Enter to confirm, Esc cancels" : "Scale around the playhead: click or Enter, Esc cancels",
                Gutter + 8, h - 10)
        } else if (animation.isEmpty) {
            context.fillStyle = theme().faint
            context.fillText("No keys yet. Click the ◆ next to any setting to animate it.",
                Gutter + 28, mode === "dope" ? rowY(list.length) + RowHeight / 2 + 4 : Ruler + 34)
        }
    }

    const tickStep = () => {
        const pps = pixelsPerSecond()
        const fps = animation.fps
        const steps = [1 / fps, 2 / fps, 5 / fps, 10 / fps, 0.5, 1, 2, 5, 10, 15, 30, 60]
        return steps.find(step => step * pps >= 64) ?? 60
    }

    const drawGrid = (h: number) => {
        const step = tickStep()
        context.strokeStyle = theme()["tl-grid"]
        context.lineWidth = 1
        for (let t = Math.ceil(viewStart / step) * step; t <= viewEnd; t += step) {
            const x = Math.round(timeToX(t)) + 0.5
            context.beginPath()
            context.moveTo(x, Ruler)
            context.lineTo(x, h)
            context.stroke()
        }
        // beats of the music, bars stronger
        if (pixelsPerSecond() * (studio.audio?.beats?.period ?? 0) > 6) {
            for (const [time, downbeat] of studio.beatsBetween(viewStart, viewEnd)) {
                const x = Math.round(timeToX(time)) + 0.5
                context.strokeStyle = downbeat ? `${theme()["tl-beat"]}80` : `${theme()["tl-beat"]}33`
                context.beginPath()
                context.moveTo(x, Ruler)
                context.lineTo(x, h)
                context.stroke()
            }
        }
        // the scene ends here
        const endX = Math.round(timeToX(animation.duration)) + 0.5
        context.strokeStyle = theme()["tl-end"]
        context.beginPath()
        context.moveTo(endX, Ruler)
        context.lineTo(endX, h)
        context.stroke()
    }

    /** The music behind the keys, so moves can land on the beat. */
    const drawWaveform = (h: number) => {
        const track = studio.audio
        if (track === null) {return}
        const settings = studio.audioSettings
        const {muted} = settings
        const middle = Ruler + (h - Ruler) / 2
        const scale = (h - Ruler) * 0.42
        context.fillStyle = muted ? theme()["tl-wave-muted"] : theme()["tl-wave"]
        context.beginPath()
        context.moveTo(Gutter, middle)
        const points: Array<[number, number]> = []
        for (let x = Gutter; x <= width(); x += 1) {
            const seconds = xToTime(x)
            const peak = Math.max(track.peakAt(settings, seconds), track.peakAt(settings, seconds + 0.5 / pixelsPerSecond()))
            points.push([x, peak * scale])
        }
        for (const [x, peak] of points) {context.lineTo(x, middle - peak)}
        for (let index = points.length - 1; index >= 0; index--) {context.lineTo(points[index][0], middle + points[index][1])}
        context.closePath()
        context.fill()
    }

    const drawRuler = (w: number) => {
        context.fillStyle = theme()["tl-head"]
        context.fillRect(0, 0, w, Ruler)
        context.fillStyle = theme()["tl-head-gutter"]
        context.fillRect(0, 0, Gutter, Ruler)
        context.strokeStyle = theme()["tl-divider"]
        context.beginPath()
        context.moveTo(0, Ruler - 0.5)
        context.lineTo(w, Ruler - 0.5)
        context.stroke()
        const step = tickStep()
        context.fillStyle = theme().faint
        context.font = "11px Geist, \"Segoe UI Variable\", system-ui, sans-serif"
        for (let t = Math.ceil(viewStart / step) * step; t <= viewEnd + 1e-9; t += step) {
            const x = Math.round(timeToX(t)) + 0.5
            if (x < Gutter) {continue}
            context.fillRect(x - 0.5, Ruler - 7, 1, 7)
            const label = frames ? String(animation.frameOf(t))
                : step >= 1 ? `${Math.round(t)}s` : `${t.toFixed(Math.abs(step * 2 - Math.round(step * 2)) < 1e-9 ? 1 : 2)}s`
            // the playhead's badge sits on the ruler: a label it would cover is left out
            // labels are centred on their tick, so a click on "2s" lands on 2 s
            const playheadX = timeToX(animation.time)
            const labelWidth = context.measureText(label).width
            const labelX = x - labelWidth / 2
            if (labelX < Gutter + 2 || (labelX + labelWidth > playheadX - 30 && labelX < playheadX + 30)) {continue}
            context.fillText(label, labelX, 9)
        }
        // markers: small flags on the ruler and a faint line through the editor
        for (const marker of studio.markers) {
            const x = Math.round(timeToX(marker)) + 0.5
            if (x < Gutter || x > w) {continue}
            context.fillStyle = theme().accent
            context.beginPath()
            context.moveTo(x - 4, Ruler - 12)
            context.lineTo(x + 4, Ruler - 12)
            context.lineTo(x + 4, Ruler - 6)
            context.lineTo(x, Ruler - 2)
            context.lineTo(x - 4, Ruler - 6)
            context.closePath()
            context.fill()
        }
        // play range edges
        for (const edge of [animation.start, animation.end]) {
            const x = timeToX(edge)
            if (x < Gutter - 1 || x > w + 1) {continue}
            context.fillStyle = theme().ink
            context.beginPath()
            context.moveTo(x, Ruler)
            context.lineTo(x + (edge === animation.start ? 7 : -7), Ruler)
            context.lineTo(x, Ruler - 9)
            context.closePath()
            context.fill()
        }
        context.font = "12px Geist, \"Segoe UI Variable\", system-ui, sans-serif"
        context.fillStyle = theme().faint
        context.fillText(mode === "dope" ? "Channels" : normalize ? "Channels · normalized" : "Channels · values", 12, Ruler / 2)
    }

    // text cut to a width with an ellipsis, so a long file name never runs under a button
    const fitText = (text: string, max: number): string => {
        if (context.measureText(text).width <= max) {return text}
        let cut = text
        while (cut.length > 1 && context.measureText(cut + "…").width > max) {cut = cut.slice(0, -1)}
        return cut + "…"
    }
    const drawGutter = (list: ReadonlyArray<Row>, h: number) => {
        context.save()
        context.beginPath()
        context.rect(0, Ruler, Gutter, h - Ruler)
        context.clip()
        context.fillStyle = theme()["tl-head"]
        context.fillRect(0, Ruler, Gutter, h - Ruler)
        const showing = new Set(graphChannels())
        list.forEach((row, index) => {
            const y = rowY(index)
            if (y + heightOf(row) < Ruler || y > h) {return}
            const middle = y + (row.kind === "audio" ? 14 : heightOf(row) / 2)
            if (index === hoverRow) {
                context.fillStyle = theme()["tl-hover"]
                context.fillRect(0, y, Gutter, heightOf(row))
            }
            if (row.kind === "layer") {
                context.fillStyle = theme().ink
                context.fillText(fitText(`${row.index + 1}  ${layerName(row.index)}`, Gutter - 20), 12, middle)
            } else if (row.kind === "picture") {
                context.fillStyle = theme()["tl-picture"]
                context.fillText(fitText(`▶  ${studio.media("plugin")?.name ?? "Picture"}`, Gutter - 20), 12, middle)
            } else if (row.kind === "audio") {
                context.fillStyle = theme()["tl-audio"]
                context.fillText(fitText(`♪  ${studio.audio?.name ?? "Music"}`, Gutter - 20), 12, middle)
                const settings = studio.audioSettings
                context.fillStyle = theme().faint
                context.font = "11px Geist, \"Segoe UI Variable\", system-ui, sans-serif"
                context.fillText(`Fades ${settings.fadeIn.toFixed(1)} / ${settings.fadeOut.toFixed(1)} s, ${settings.loop ? "loops" : "once"}`, 12, middle + 16)
                if (settings.muted) {
                    context.font = "11px Geist, \"Segoe UI Variable\", system-ui, sans-serif"
                    context.fillStyle = theme()["tl-muted"]
                    context.fillText("Muted", Gutter - 8 - context.measureText("Muted").width, middle + 16)
                }
                context.font = "12px Geist, \"Segoe UI Variable\", system-ui, sans-serif"
            } else if (row.kind === "summary") {
                context.fillStyle = theme().ink
                context.fillText(mode === "dope" ? "Summary" : "All channels", 12, middle)
            } else if (row.kind === "group") {
                context.fillStyle = theme().ink
                context.fillText(`${collapsed.has(row.name) ? "▸" : "▾"}  ${row.name}`, 10, middle)
            } else {
                const active = mode === "graph" && showing.has(row.channel)
                context.fillStyle = row.color
                context.fillRect(22, middle - 4, 8, 8)
                context.fillStyle = shown.has(row.channel) || active ? theme().ink : theme().faint
                context.fillText(row.label, 38, middle)
                if (index === hoverRow) {
                    context.fillStyle = theme().faint
                    context.fillText("×", Gutter - 18, middle)
                }
            }
        })
        context.restore()
        context.fillStyle = theme()["tl-divider"]
        context.fillRect(Gutter - 1, 0, 1, h)
    }

    const drawDope = (list: ReadonlyArray<Row>, h: number) => {
        list.forEach((row, index) => {
            const y = rowY(index)
            if (y + heightOf(row) < Ruler || y > h) {return}
            const middle = y + RowHeight / 2
            if (row.kind === "audio") {
                drawAudioClip(y)
                return
            }
            if (row.kind === "layer") {
                drawLayerClips(row.index, y)
                return
            }
            if (row.kind === "picture") {
                drawPictureClip(y)
                return
            }
            const byFrame = rowFrames(row)
            // holds: a bar between two keys of a channel with the same value
            if (row.kind === "channel") {
                const keys = animation.keys(row.channel)
                for (let i = 0; i + 1 < keys.length; i++) {
                    if (keys[i].interp === "constant" || Math.abs(keys[i].value - keys[i + 1].value) < 1e-9) {
                        context.fillStyle = theme()["tl-hold"]
                        context.fillRect(timeToX(keys[i].time), middle - 3, timeToX(keys[i + 1].time) - timeToX(keys[i].time), 6)
                    }
                }
            }
            for (const [frame, keys] of byFrame) {
                const x = timeToX(frame / animation.fps)
                const selected = keys.every(key => selection.has(key.id))
                const size = row.kind === "channel" ? 5 : 5.5
                const fill = selected ? theme()["tl-selected"] : row.kind === "channel" ? theme().ink : row.kind === "group" ? theme()["tl-group-key"] : theme().faint
                diamond(x, middle, size, fill, theme()["tl-bg"])
            }
        })
    }

    /** The moving picture (a video or recording) as a clip, with a mark where it loops */
    const drawPictureClip = (y: number) => {
        const media = studio.media("plugin")
        if (media === null || !media.isAnimated) {return}
        const {offset, speed, trimIn, trimOut, loop} = studio.timing("plugin")
        const start = Math.min(trimIn, media.duration - 0.01)
        const end = trimOut > start ? Math.min(trimOut, media.duration) : media.duration
        const length = (end - start) / speed
        const clipEnd = loop ? viewEnd : offset + length
        const x0 = Math.max(Gutter, timeToX(offset)), x1 = Math.min(width(), timeToX(clipEnd))
        if (x1 <= x0) {return}
        context.fillStyle = theme()["tl-picture-bg"]
        context.fillRect(x0, y + 2, x1 - x0, RowHeight - 4)
        context.fillStyle = theme()["tl-picture"]
        context.fillRect(x0, y + 2, Math.min(x1 - x0, Math.max(0, timeToX(offset + length) - x0)), 2)
        context.fillStyle = `${theme()["tl-picture"]}66`
        for (let mark = offset + length; loop && mark < viewEnd && length > 0.05; mark += length) {
            context.fillRect(timeToX(mark), y + 4, 1, RowHeight - 8)
        }
    }

    /** The music as a clip: drag it to slide, drag its edges to trim. */
    const muteBox = (x0: number, top: number, height: number): [number, number] =>
        [Math.max(x0, Gutter) + 8, top + (height - MuteHeight) / 2]
    // a small speaker, with a cross when muted
    const drawSpeaker = (cx: number, cy: number, muted: boolean) => {
        context.save()
        context.fillStyle = muted ? theme()["tl-speaker-muted"] : theme()["tl-speaker"]
        context.strokeStyle = context.fillStyle
        context.lineWidth = 1.5
        context.beginPath()
        context.moveTo(cx - 6, cy - 2.5); context.lineTo(cx - 3, cy - 2.5); context.lineTo(cx + 1, cy - 6)
        context.lineTo(cx + 1, cy + 6); context.lineTo(cx - 3, cy + 2.5); context.lineTo(cx - 6, cy + 2.5)
        context.closePath(); context.fill()
        context.beginPath()
        if (muted) {
            context.moveTo(cx + 3.5, cy - 3); context.lineTo(cx + 8.5, cy + 3)
            context.moveTo(cx + 8.5, cy - 3); context.lineTo(cx + 3.5, cy + 3)
        } else {
            context.arc(cx + 2, cy, 4, -0.9, 0.9)
            context.moveTo(cx + 2 + 7 * Math.cos(-0.9), cy + 7 * Math.sin(-0.9))
            context.arc(cx + 2, cy, 7, -0.9, 0.9)
        }
        context.stroke()
        context.restore()
    }
    const drawAudioClip = (y: number) => {
        const track = studio.audio
        if (track === null) {return}
        const settings = studio.audioSettings
        const [start, end] = track.clip(settings)
        const x0 = Math.max(Gutter, timeToX(start))
        const x1 = Math.min(width(), Number.isFinite(end) ? timeToX(end) : width())
        if (x1 <= x0) {return}
        const top = y + 4, height = AudioHeight - 9
        context.fillStyle = settings.muted ? theme()["tl-audio-muted-bg"] : theme()["tl-audio-bg"]
        context.fillRect(x0, top, x1 - x0, height)
        // the waveform, with its fades shaped into it
        context.fillStyle = settings.muted ? theme()["tl-quiet"] : theme()["tl-audio"]
        const middle = top + height / 2
        const clipEnd = Number.isFinite(end) ? end : viewEnd
        for (let x = Math.ceil(x0); x < x1; x++) {
            const t = xToTime(x)
            const fade = Math.min(1, settings.fadeIn > 0 ? (t - start) / settings.fadeIn : 1,
                settings.fadeOut > 0 && Number.isFinite(end) ? (clipEnd - t) / settings.fadeOut : 1)
            const peak = track.peakAt(settings, t) * (height / 2 - 2) * Math.max(0, fade)
            context.fillRect(x, middle - peak, 1, peak * 2 || 1)
        }
        // fade curves and their handles: drag the squares along the top
        context.strokeStyle = theme().ink
        context.lineWidth = 1
        const fadeInX = timeToX(start + settings.fadeIn), fadeOutX = Number.isFinite(end) ? timeToX(end - settings.fadeOut) : Number.NaN
        context.beginPath()
        if (settings.fadeIn > 0) {
            context.moveTo(timeToX(start), top + height)
            context.lineTo(fadeInX, top)
        }
        if (Number.isFinite(fadeOutX) && settings.fadeOut > 0) {
            context.moveTo(fadeOutX, top)
            context.lineTo(timeToX(end), top + height)
        }
        context.stroke()
        context.fillStyle = theme().ink
        if (fadeInX >= Gutter && fadeInX <= width()) {context.fillRect(fadeInX - 4, top - 1, 8, 8)}
        if (Number.isFinite(fadeOutX) && fadeOutX >= Gutter && fadeOutX <= width()) {context.fillRect(fadeOutX - 4, top - 1, 8, 8)}
        // the mute button on the clip itself, at its lower left where it stays in view
        const [mx, my] = muteBox(x0, top, height)
        context.fillStyle = settings.muted ? theme()["tl-muted"] : theme()["tl-mute-button"]
        context.fillRect(mx, my, MuteWidth, MuteHeight)
        drawSpeaker(mx + MuteWidth / 2, my + MuteHeight / 2, settings.muted)
        // trim handles on the clip edges
        if (timeToX(start) >= Gutter) {context.fillRect(timeToX(start), top, 3, height)}
        if (Number.isFinite(end) && timeToX(end) <= width()) {context.fillRect(timeToX(end) - 3, top, 3, height)}
        if (settings.loop) {
            const length = track.trimEnd(settings) - Math.min(settings.trimIn, track.duration)
            context.fillStyle = theme()["tl-loop"]
            for (let loop = start + length; loop < viewEnd && length > 0.05; loop += length) {
                context.fillRect(timeToX(loop), top + 2, 1, height - 4)
            }
        }
    }

    // ---------- layers as clips: one bar for every stretch a layer is visible, drag to move, edges to trim

    const LayerParams = ["x", "y", "s", "r", "a", "w", "b"] as const
    type Clip = { start: number, end: number, label: string }
    let clipCache: Map<number, Array<Clip>> = new Map()
    const layerName = (index: number): string => {
        const {media, state} = studio.overlay(index)
        const text = state.text?.content.split("\n")[0].trim()
        return text !== undefined && text !== "" ? `“${text}”` : media?.name ?? `Layer ${index + 1}`
    }
    const clipsOf = (index: number): Array<Clip> => {
        const cached = clipCache.get(index)
        if (cached !== undefined) {return cached}
        const {media, state} = studio.overlay(index)
        const result: Array<Clip> = []
        if (media === null) {return result}
        const alpha = overlayKey(index, "a"), reveal = overlayKey(index, "w")
        const lines = state.text?.content.split("\n") ?? []
        const labelAt = (time: number) => {
            if (state.text === null) {return media.name}
            if (state.reveal === "lines" && lines.length > 1) {
                const progress = animation.valueAt(reveal, time) ?? studio.params.values[reveal]
                return lines[Math.min(lines.length - 1, Math.max(0, Math.floor(progress * lines.length - 1e-6)))]
            }
            return lines[0]
        }
        // frame by frame, each time worked out like the time of a key, so a cut key is never missed by a rounding error
        const frames = Math.floor(animation.duration * animation.fps + 1e-6)
        let start: number | null = null
        for (let frame = 0; frame <= frames; frame++) {
            const time = frame / animation.fps
            const visible = state.visible && (animation.valueAt(alpha, time) ?? studio.params.values[alpha]) > 0.001
            if (visible && start === null) {start = time}
            if (!visible && start !== null) {
                result.push({start, end: time, label: labelAt((start + time) / 2)})
                start = null
            }
        }
        if (start !== null) {result.push({start, end: animation.duration, label: labelAt((start + animation.duration) / 2)})}
        clipCache.set(index, result)
        return result
    }
    const drawLayerClips = (index: number, y: number) => {
        const top = y + 4, height = ClipHeight - 8
        for (const clip of clipsOf(index)) {
            const x0 = Math.max(Gutter, timeToX(clip.start)), x1 = Math.min(width(), timeToX(clip.end))
            if (x1 - x0 < 1) {continue}
            context.fillStyle = theme()["tl-clip"]
            context.fillRect(x0, top, x1 - x0, height)
            context.save()
            context.beginPath()
            context.rect(x0 + 6, top, Math.max(0, x1 - x0 - 12), height)
            context.clip()
            context.fillStyle = theme()["tl-clip-ink"]
            context.font = "11px Geist, \"Segoe UI Variable\", system-ui, sans-serif"
            const length = `${(clip.end - clip.start).toFixed(1)}s`
            const lengthWidth = context.measureText(length).width
            const room = x1 - x0 - 12
            context.fillText(clip.label, x0 + 6, top + height / 2)
            if (room > lengthWidth + context.measureText(clip.label).width + 12) {
                context.fillStyle = theme()["tl-clip-dim"]
                context.fillText(length, x1 - 6 - lengthWidth, top + height / 2)
            }
            context.restore()
        }
        context.font = "12px Geist, \"Segoe UI Variable\", system-ui, sans-serif"
    }
    // a bar starts on the first visible frame, its fade-in key sits one frame before: a frame of slack on both sides
    /**
     * A layer that is simply on (no opacity keys at this edge) gets a hard cut there first, two opacity keys one frame
     * apart, so dragging the edge of its bar sets when it appears or disappears. Sliding a bar cuts both of its ends.
     */
    const ensureCut = (index: number, clip: Clip, part: "slide" | "in" | "out", edge: number) => {
        const alpha = overlayKey(index, "a")
        const frame = 1 / animation.fps
        const opacity = Math.max(0.05, animation.valueAt(alpha, (clip.start + clip.end) / 2) ?? studio.params.values[alpha])
        const hasAlphaKey = (from: number, to: number) => animation.keys(alpha).some(key => key.time >= from - frame && key.time <= to + frame)
        const cut = (time: number, value: number) => {
            const at = animation.snap(clamp(time, 0, animation.duration))
            animation.setKeys([[alpha, value]], at)
            return at
        }
        const cuts: Array<number> = []
        if ((part === "in" || part === "slide") && !hasAlphaKey(clip.start, clip.start + edge)) {
            cuts.push(cut(clip.start, 0), cut(clip.start + frame, opacity))
        }
        if ((part === "out" || part === "slide") && !hasAlphaKey(clip.end - edge, clip.end)) {
            cuts.push(cut(clip.end - frame, opacity), cut(clip.end, 0))
        }
        if (cuts.length === 0) {return}
        // the first key of each pair holds its value, so the layer pops on or off exactly at the cut
        const ids = new Set(animation.keys(alpha).filter((key, at, keys) => cuts.some(time => Math.abs(key.time - time) < frame / 2)
            && keys[at + 1] !== undefined).map(key => key.id))
        animation.applyPreset(ids, "constant")
        clipCache = new Map()
    }
    const layerKeys = (index: number, from: number, to: number) => {
        const slack = 1.01 / animation.fps
        return LayerParams.flatMap(param => animation.keys(overlayKey(index, param)))
            .filter(key => key.time >= from - slack && key.time <= to + slack)
    }

    const drawGraph = () => {
        const channels = graphChannels()
        // value grid in value mode
        if (!normalize && channels.length > 0) {
            const [low, high] = currentRanges.get(channels[0])!
            const raw = (high - low) / 5
            const magnitude = 10 ** Math.floor(Math.log10(raw))
            const step = [1, 2, 5, 10].map(m => m * magnitude).find(s => s >= raw) ?? raw
            context.font = "10px Geist, \"Segoe UI Variable\", system-ui, sans-serif"
            for (let v = Math.ceil(low / step) * step; v <= high; v += step) {
                const y = Math.round(valueToY(channels[0], v)) + 0.5
                context.strokeStyle = theme()["tl-grid"]
                context.beginPath()
                context.moveTo(Gutter, y)
                context.lineTo(width(), y)
                context.stroke()
                context.fillStyle = theme()["tl-quiet"]
                context.fillText(String(Math.round(v * 1000) / 1000), Gutter + 4, y - 6)
            }
            context.font = "12px Geist, \"Segoe UI Variable\", system-ui, sans-serif"
        }
        for (const channel of channels) {
            const color = colorOf(channel)
            const keys = animation.keys(channel)
            // the curve, sampled every two pixels
            context.strokeStyle = color
            context.lineWidth = 1.5
            context.beginPath()
            for (let x = Gutter; x <= width(); x += 2) {
                const value = animation.valueAt(channel, xToTime(x))
                if (value === null) {continue}
                const y = valueToY(channel, value)
                if (x === Gutter) {context.moveTo(x, y)} else {context.lineTo(x, y)}
            }
            context.stroke()
            keys.forEach((key, index) => {
                const x = timeToX(key.time), y = valueToY(channel, key.value)
                const selected = selection.has(key.id)
                if (selected) {
                    for (const side of ["left", "right"] as const) {
                        if (!handleVisible(keys, index, side)) {continue}
                        const handle = key[side]
                        const hx = timeToX(key.time + handle.dt), hy = valueToY(channel, key.value + handle.dv)
                        context.strokeStyle = theme()["tl-handle"]
                        context.lineWidth = 1
                        context.beginPath()
                        context.moveTo(x, y)
                        context.lineTo(hx, hy)
                        context.stroke()
                        context.fillStyle = theme().ink
                        context.beginPath()
                        context.arc(hx, hy, 3.5, 0, Math.PI * 2)
                        context.fill()
                    }
                }
                context.fillStyle = selected ? theme()["tl-selected"] : theme()["tl-bg"]
                context.strokeStyle = selected ? theme()["tl-selected"] : color
                context.lineWidth = 1.5
                context.beginPath()
                context.rect(x - 3.5, y - 3.5, 7, 7)
                context.fill()
                context.stroke()
            })
        }
    }

    const handleVisible = (keys: ReadonlyArray<Key>, index: number, side: "left" | "right"): boolean =>
        side === "left"
            ? index > 0 && keys[index - 1].interp === "bezier"
            : index < keys.length - 1 && keys[index].interp === "bezier"

    // --- hit testing

    type Hit =
        | { kind: "ruler" }
        | { kind: "edge", edge: "start" | "end" }
        | { kind: "gutter", row: number, remove: boolean }
        | { kind: "keys", keys: Array<Key> }
        | { kind: "handle", channel: NumberKey, key: Key, side: "left" | "right" }
        | { kind: "audio", part: "slide" | "in" | "out" | "fadeIn" | "fadeOut" }
        | { kind: "mute" }
        | { kind: "clip", index: number, clip: Clip, part: "slide" | "in" | "out" }
        | { kind: "empty" }

    const hitTest = (x: number, y: number): Hit => {
        if (y < Ruler) {
            for (const edge of ["start", "end"] as const) {
                if (x >= Gutter && Math.abs(x - timeToX(animation[edge])) < 7 && y > Ruler - 12) {return {kind: "edge", edge}}
            }
            return {kind: "ruler"}
        }
        if (x < Gutter) {return {kind: "gutter", row: rowAt(y), remove: x > Gutter - 26}}
        if (mode === "dope") {
            const rowIndex = rowAt(y)
            const row = rows()[rowIndex]
            if (row === undefined) {return {kind: "empty"}}
            if (row.kind === "layer") {
                for (const clip of clipsOf(row.index)) {
                    const x0 = timeToX(clip.start), x1 = timeToX(clip.end)
                    if (x < x0 - 4 || x > x1 + 4) {continue}
                    const edge = Math.min(6, (x1 - x0) / 3)
                    return {kind: "clip", index: row.index, clip, part: x < x0 + edge ? "in" : x > x1 - edge ? "out" : "slide"}
                }
                return {kind: "empty"}
            }
            if (row.kind === "audio") {
                const track = studio.audio
                if (track === null) {return {kind: "empty"}}
                const settings = studio.audioSettings
                const [start, end] = track.clip(settings)
                const startX = timeToX(start), endX = Number.isFinite(end) ? timeToX(end) : Number.POSITIVE_INFINITY
                // the fade squares sit along the top of the lane
                const top = rowY(rowIndex) + 4
                if (y < top + 12) {
                    if (Math.abs(x - timeToX(start + settings.fadeIn)) < 7) {return {kind: "audio", part: "fadeIn"}}
                    if (Number.isFinite(end) && Math.abs(x - timeToX(end - settings.fadeOut)) < 7) {return {kind: "audio", part: "fadeOut"}}
                }
                const [mx, my] = muteBox(startX, top, AudioHeight - 9)
                if (x >= mx && x <= mx + MuteWidth && y >= my && y <= my + MuteHeight && startX < width()) {return {kind: "mute"}}
                if (Math.abs(x - startX) < 6) {return {kind: "audio", part: "in"}}
                if (Math.abs(x - endX) < 6) {return {kind: "audio", part: "out"}}
                return x > startX && x < endX ? {kind: "audio", part: "slide"} : {kind: "empty"}
            }
            // the nearest diamond wins, they crowd together when zoomed out
            let best: Nullable<Array<Key>> = null, bestDistance = 7
            for (const [frame, keys] of rowFrames(row)) {
                const distance = Math.abs(timeToX(frame / animation.fps) - x)
                if (distance <= bestDistance) {
                    best = keys
                    bestDistance = distance
                }
            }
            return best === null ? {kind: "empty"} : {kind: "keys", keys: best}
        }
        const channels = graphChannels()
        for (const channel of channels) {
            const keys = animation.keys(channel)
            for (let index = 0; index < keys.length; index++) {
                const key = keys[index]
                if (!selection.has(key.id)) {continue}
                for (const side of ["left", "right"] as const) {
                    if (!handleVisible(keys, index, side)) {continue}
                    const hx = timeToX(key.time + key[side].dt), hy = valueToY(channel, key.value + key[side].dv)
                    if (Math.hypot(hx - x, hy - y) < 7) {return {kind: "handle", channel, key, side}}
                }
            }
        }
        let best: Nullable<Key> = null, bestDistance = 7
        for (const channel of channels) {
            for (const key of animation.keys(channel)) {
                const distance = Math.hypot(timeToX(key.time) - x, valueToY(channel, key.value) - y)
                if (distance < bestDistance) {
                    best = key
                    bestDistance = distance
                }
            }
        }
        return best === null ? {kind: "empty"} : {kind: "keys", keys: [best]}
    }

    const originals = (): Map<number, Original> => {
        const map = new Map<number, Original>()
        for (const {channel, key} of animation.allKeys()) {
            if (selection.has(key.id)) {map.set(key.id, {channel, time: key.time, value: key.value})}
        }
        return map
    }

    const local = (event: { clientX: number, clientY: number }) => {
        const rect = canvas.getBoundingClientRect()
        return {x: event.clientX - rect.left, y: event.clientY - rect.top}
    }

    const applyMove = (current: { x: number, y: number }) => {
        if (drag?.kind !== "move") {return}
        // the earliest selected key leads, it snaps to a beat or a frame and the others follow
        const lead = Math.min(...Array.from(drag.originals.values(), ({time}) => time))
        const raw = lead + (current.x - drag.x) / pixelsPerSecond()
        const dt = studio.snapTime(raw, 14 / pixelsPerSecond()) - lead
        const changes = new Map<number, { time: number, value?: number }>()
        for (const [id, original] of drag.originals) {
            const change: { time: number, value?: number } = {time: original.time + dt}
            if (mode === "graph") {
                change.value = original.value + yToValue(original.channel, current.y) - yToValue(original.channel, drag.y)
            }
            changes.set(id, change)
        }
        animation.transform(changes)
    }

    const applyScale = (current: { x: number }) => {
        if (drag?.kind !== "scale") {return}
        const pivot = timeToX(animation.time)
        const factor = Math.abs(drag.x - pivot) < 2 ? 1 : (current.x - pivot) / (drag.x - pivot)
        const changes = new Map<number, { time: number }>()
        for (const [id, original] of drag.originals) {
            changes.set(id, {time: animation.time + (original.time - animation.time) * factor})
        }
        animation.transform(changes)
    }

    const finishDrag = (cancel: boolean) => {
        if (drag?.kind === "move" || drag?.kind === "scale") {
            if (cancel) {
                animation.transform(new Map(Array.from(drag.originals, ([id, {time, value}]) => [id, {time, value}])))
            }
            animation.settle(new Set(drag.originals.keys()))
        } else if (drag?.kind === "box") {
            boxSelect(drag)
        } else if (drag?.kind === "clip") {
            if (cancel) {animation.transform(new Map(Array.from(drag.originals, ([id, time]) => [id, {time}])))}
            animation.settle(new Set(drag.originals.keys()))
        }
        drag = null
        studio.history.hold(false)
        redraw()
    }

    const boxSelect = (box: Extract<Drag, { kind: "box" }>) => {
        if (!box.add) {selection.clear()}
        const left = Math.min(box.x, box.x2), right = Math.max(box.x, box.x2)
        const top = Math.min(box.y, box.y2), bottom = Math.max(box.y, box.y2)
        if (mode === "dope") {
            rows().forEach((row, index) => {
                const middle = rowY(index) + heightOf(row) / 2
                if (middle < top || middle > bottom) {return}
                for (const channel of rowChannels(row)) {
                    for (const key of animation.keys(channel)) {
                        const x = timeToX(key.time)
                        if (x >= left && x <= right) {selection.add(key.id)}
                    }
                }
            })
        } else {
            for (const channel of graphChannels()) {
                for (const key of animation.keys(channel)) {
                    const x = timeToX(key.time), y = valueToY(channel, key.value)
                    if (x >= left && x <= right && y >= top && y <= bottom) {selection.add(key.id)}
                }
            }
        }
        update()
    }

    // --- actions

    const setMode = (next: "dope" | "graph") => {
        mode = next
        update()
    }

    // the view never shows time before 0: nothing can be there
    const clampView = () => {
        if (viewStart < 0) {
            viewEnd -= viewStart
            viewStart = 0
        }
    }

    const frameAll = () => {
        const times = animation.allKeys().map(({key}) => key.time)
        const low = Math.min(0, ...times), high = Math.max(animation.duration, ...times)
        const pad = (high - low) * 0.02
        viewStart = low - pad
        viewEnd = high + pad
        clampView()
        redraw()
    }

    const deleteSelected = () => {
        if (selection.size === 0) {return}
        animation.removeKeys(selection)
        selection.clear()
        update()
    }

    const startModal = (kind: "move" | "scale") => {
        if (selection.size === 0 || drag !== null || studio.isBusy) {return}
        drag = kind === "move"
            ? {kind, x: mouse.x, y: mouse.y, originals: originals(), modal: true}
            : {kind, x: mouse.x, originals: originals(), modal: true}
        studio.history.hold(true)
        redraw()
    }

    const jumpKey = (direction: 1 | -1) => {
        const times = [...animation.keyTimes(), ...studio.markers].sort((a, b) => a - b)
        const now = animation.time
        const target = direction > 0
            ? times.find(t => t > now + 1e-6)
            : times.slice().reverse().find(t => t < now - 1e-6)
        if (target !== undefined) {
            studio.setSpeed(0)
            animation.time = target
        }
    }

    const snapToMarker = (time: number, tolerance: number) => {
        const near = studio.markers.find(marker => Math.abs(marker - time) <= tolerance)
        return near ?? time
    }

    const setRangeEdge = (edge: "start" | "end") => {
        const time = animation.time
        if (edge === "start") {
            animation.setRange(Math.min(time, animation.end - 1 / animation.fps), animation.end)
        } else {
            animation.setRange(animation.start, Math.max(time, animation.start + 1 / animation.fps))
        }
        studio.showMessage(`${edge === "start" ? "In" : "Out"} point at ${clock(time)}.`)
    }

    const step = (count: number) => {
        studio.setSpeed(0)
        animation.time = animation.snap(animation.time + count / animation.fps)
    }

    const update = () => {
        const existing = new Set(animation.allKeys().map(({key}) => key.id))
        for (const id of Array.from(selection)) {
            if (!existing.has(id)) {selection.delete(id)}
        }
        const playing = studio.playing
        play.classList.toggle("playing", playing && studio.speed > 0)
        play.setAttribute("aria-label", playing ? "Stop" : "Play")
        back.classList.toggle("active", studio.speed < 0)
        forward.classList.toggle("active", studio.speed > 1)
        back.querySelector(".speed")!.textContent = studio.speed < -1 ? `${-studio.speed}×` : ""
        forward.querySelector(".speed")!.textContent = studio.speed > 1 ? `${studio.speed}×` : ""
        time.textContent = clock(animation.time)
        time.dataset.total = clock(animation.duration)
        if (document.activeElement !== duration) {duration.value = String(animation.duration)}
        if (shownDuration !== animation.duration) {
            shownDuration = animation.duration
            viewStart = 0
            viewEnd = animation.duration
        }
        fps.value = String(animation.fps)
        setOn(loop, studio.loop)

        snap.hidden = studio.audio?.beats == null
        setOn(snap, studio.snapBeats)
        setOn(record, studio.autoKey)
        keyAll.classList.toggle("dirty", studio.hasUnkeyedChanges)
        interpolation.disabled = selection.size === 0 || studio.isBusy
        remove.disabled = selection.size === 0 || studio.isBusy
        // the key tools stay in place and are greyed out until keys are selected, so the toolbar never jumps
        setOn(dope, mode === "dope")
        setOn(graph, mode === "graph")
        undo.disabled = studio.isBusy
        redo.disabled = studio.isBusy
        const ref = selectedRef()
        // the key's time and value show at the end of the toolbar, after everything else, so nothing moves when it appears.
        // Its room is kept while no key is picked: on a narrow window it wraps to a line of its own, and showing it then
        // would push the canvas down under a key being pressed
        inspector.style.visibility = ref === null ? "hidden" : ""
        if (ref !== null) {
            inspectorLabel.textContent = channelLabel(ref.channel)
            inspectorLabel.title = channelLabel(ref.channel)
            const timeLabel = keyTime.parentElement?.firstChild
            if (timeLabel !== null && timeLabel !== undefined) {timeLabel.textContent = frames ? "Frame" : "Time"}
            keyTime.step = frames ? "1" : String(1 / animation.fps)
            if (document.activeElement !== keyTime) {
                keyTime.value = frames ? String(animation.frameOf(ref.key.time)) : ref.key.time.toFixed(3)
            }
            if (document.activeElement !== keyValue) {keyValue.value = String(Math.round(ref.key.value * 10000) / 10000)}
        }
        redraw()
    }

    Actions.add(
        {id: "play", label: "Play / stop", group: "Playback", shortcut: "Space", run: () => studio.togglePlay()},
        {id: "to-start", label: "Go to the start of the range", group: "Playback", shortcut: "Shift ←", run: () => animation.time = animation.start},
        {id: "to-end", label: "Go to the end of the range", group: "Playback", shortcut: "Shift →", run: () => animation.time = animation.end},
        {id: "loop", label: "Toggle loop", group: "Playback", run: () => studio.loop = !studio.loop},
        {id: "marker", label: "Add or remove a marker", group: "Timeline", shortcut: "M", run: () => studio.toggleMarker(animation.snap(animation.time))},
        {id: "clear-markers", label: "Clear all markers", group: "Timeline", run: () => studio.clearMarkers()},
        {id: "in", label: "Set in point at the playhead", group: "Timeline", shortcut: "[", run: () => setRangeEdge("start")},
        {id: "out", label: "Set out point at the playhead", group: "Timeline", shortcut: "]", run: () => setRangeEdge("end")},
        {id: "key-all", label: "Key animated and changed settings", group: "Animation", shortcut: "I", run: () => studio.keyAll()},
        {id: "clear-keys", label: "Delete every key", group: "Animation", run: async () => {
            if (await confirmAction({title: "Delete every key?", text: "All animation keys in this project are removed. Ctrl + Z brings them back.", action: "Delete keys", danger: true})) {studio.clearKeys()}
        }},
        {id: "auto-key", label: "Toggle auto-key", group: "Animation", run: () => studio.autoKey = !studio.autoKey},
        {id: "snap", label: "Toggle snap to beats", group: "Audio", run: () => studio.snapBeats = !studio.snapBeats},
        {id: "fit-music", label: "Fit length to music", group: "Audio", run: () => studio.fitToMusic()},
        {id: "bars", label: "Round range to bars", group: "Audio", run: () => studio.roundToBars()},
        ...[...Motions, ...Transitions].map(([kind, label]) => ({
            id: `motion-${kind}`, label: `Motion: ${label}`, group: "Motion", keywords: "camera move preset", run: () => studio.applyMotion(kind)
        })),
        ...TitlePresets.map(([id, label]) => ({
            id: `title-${id}`, label: `Title: ${label}`, group: "Layers", keywords: "text animated title preset", run: () => void studio.addTitle(id)
        })),
        {id: "dope", label: "Dope sheet", group: "Timeline", shortcut: "D", run: () => setMode("dope")},
        {id: "graph", label: "Graph editor", group: "Timeline", shortcut: "D", run: () => setMode("graph")},
        {id: "timeline-frame", label: "Show the whole timeline", group: "Timeline", shortcut: "Home", run: () => frameAll()},
        {id: "undo", label: "Undo", group: "Edit", shortcut: "Ctrl Z", run: () => studio.undo()},
        {id: "redo", label: "Redo", group: "Edit", shortcut: "Ctrl Shift Z", run: () => studio.redo()},
        {id: "shortcuts", label: "Keyboard shortcuts", group: "Help", shortcut: "?", run: () => toggleHelp()}
    )

    // --- events

    lifecycle.ownAll(
        // clip bars are worked out again whenever keys, layers or values change
        animation.subscribeChanges(() => clipCache = new Map()),
        studio.subscribeLayers(() => clipCache = new Map()),
        studio.params.subscribe(() => clipCache = new Map()),
        animation.subscribeChanges(update),
        animation.subscribeTime(() => {
            time.textContent = clock(animation.time)
            time.dataset.total = clock(animation.duration)
            keyAll.classList.toggle("dirty", studio.hasUnkeyedChanges)
            redraw()
        }),
        studio.subscribeState(update),
        studio.subscribeLayers(update),
        studio.subscribeBusy(busy => {
            [toStart, back, play, forward, toEnd, duration, fps, record, keyAll, motion].forEach(control => control.disabled = busy)
            update()
        }),
        Events.subscribe(canvas, "pointerdown", event => {
            canvas.focus()
            if (studio.isBusy) {return}
            const point = local(event)
            mouse = point
            if (drag !== null && (drag.kind === "move" || drag.kind === "scale") && drag.modal) {
                finishDrag(event.button === 2)
                return
            }
            if (event.button === 1 || (event.button === 0 && event.altKey && mode === "dope")) {
                drag = {kind: "pan", x: point.x, start: viewStart, end: viewEnd}
                canvas.setPointerCapture(event.pointerId)
                return
            }
            if (event.button !== 0) {return}
            press = {x: point.x, y: point.y, moved: false, narrow: null}
            const hit = hitTest(point.x, point.y)
            canvas.setPointerCapture(event.pointerId)
            switch (hit.kind) {
                case "ruler":
                    studio.setSpeed(0)
                    drag = {kind: "scrub"}
                    animation.time = clamp(snapToMarker(studio.snapTime(xToTime(point.x), 14 / pixelsPerSecond()), 8 / pixelsPerSecond()), 0, animation.duration)
                    studio.scrubAudio(animation.time)
                    break
                case "edge":
                    drag = {kind: "range", edge: hit.edge}
                    break
                case "gutter": {
                    const row = rows()[hit.row]
                    if (row === undefined) {break}
                    if (row.kind === "group") {
                        if (collapsed.has(row.name)) {collapsed.delete(row.name)} else {collapsed.add(row.name)}
                    } else if (row.kind === "channel" && hit.remove) {
                        animation.removeChannel(row.channel)
                        shown.delete(row.channel)
                    } else if (row.kind === "channel") {
                        const add = event.shiftKey || event.ctrlKey || event.metaKey
                        if (!add) {
                            shown.clear()
                            selection.clear()
                        }
                        shown.add(row.channel)
                        animation.keys(row.channel).forEach(key => selection.add(key.id))
                    } else {
                        shown.clear()
                        if (mode === "dope") {animation.allKeys().forEach(({key}) => selection.add(key.id))}
                    }
                    update()
                    break
                }
                case "keys": {
                    const allSelected = hit.keys.every(key => selection.has(key.id))
                    if (event.shiftKey) {
                        hit.keys.forEach(key => allSelected ? selection.delete(key.id) : selection.add(key.id))
                    } else if (!allSelected) {
                        selection.clear()
                        hit.keys.forEach(key => selection.add(key.id))
                    } else if (selection.size > hit.keys.length) {
                        // a click without a drag on part of a selection selects just that part
                        press.narrow = hit.keys
                    }
                    if (selection.size > 0) {drag = {kind: "move", x: point.x, y: point.y, originals: originals(), modal: false}}
                    update()
                    break
                }
                case "handle":
                    drag = {kind: "handle", channel: hit.channel, key: hit.key, side: hit.side}
                    break
                case "mute":
                    studio.setAudio({muted: !studio.audioSettings.muted})
                    break
                case "audio": {
                    const track = studio.audio
                    if (track === null) {break}
                    const settings = studio.audioSettings
                    drag = {kind: "audio", part: hit.part, x: point.x, offset: settings.offset, trimIn: settings.trimIn, trimEnd: track.trimEnd(settings),
                        fadeIn: settings.fadeIn, fadeOut: settings.fadeOut}
                    break
                }
                case "clip": {
                    // the keys of this stretch move: all of them to slide, the ones of its fade-in or fade-out to trim
                    const {clip, index, part} = hit
                    const edge = Math.min(0.75, (clip.end - clip.start) / 2)
                    // held first, so the opacity keys of the cut and the drag are one undo step
                    studio.history.hold(true)
                    ensureCut(index, clip, part, edge)
                    const keys = part === "slide" ? layerKeys(index, clip.start, clip.end)
                        : part === "in" ? layerKeys(index, clip.start, clip.start + edge) : layerKeys(index, clip.end - edge, clip.end)
                    drag = {kind: "clip", part, x: point.x, originals: new Map(keys.map(key => [key.id, key.time]))}
                    break
                }
                case "empty":
                    drag = {kind: "box", x: point.x, y: point.y, x2: point.x, y2: point.y, add: event.shiftKey}
                    break
            }
            // one drag is one undo step, however slowly it moves
            if (drag !== null) {studio.history.hold(true)}
        }),
        Events.subscribe(canvas, "pointermove", event => {
            const point = local(event)
            mouse = point
            const row = point.x < Gutter && point.y > Ruler ? rowAt(point.y) : -1
            if (row !== hoverRow) {
                hoverRow = row
                redraw()
            }
            if (drag === null) {
                // the pointer shows what a drag would do: move a clip, or trim and fade its edges
                const hit = hitTest(point.x, point.y)
                canvas.style.cursor = hit.kind === "mute" ? "pointer" : (hit.kind === "clip" || hit.kind === "audio")
                    ? (hit.part === "slide" ? "grab" : "ew-resize") : ""
                canvas.title = hit.kind === "mute" ? (studio.audioSettings.muted ? "Unmute the music" : "Mute the music, also in the render") : ""
                return
            }
            // a click that wobbles a pixel or two must not nudge keys, clips or the music
            if (!press.moved && !((drag.kind === "move" || drag.kind === "scale") && drag.modal)) {
                if (Math.hypot(point.x - press.x, point.y - press.y) < 4) {
                    if (drag.kind === "move" || drag.kind === "clip" || drag.kind === "audio" || drag.kind === "handle" || drag.kind === "range") {return}
                } else {
                    press.moved = true
                }
            }
            switch (drag.kind) {
                case "scrub":
                    animation.time = clamp(snapToMarker(studio.snapTime(xToTime(point.x), 14 / pixelsPerSecond()), 8 / pixelsPerSecond()), 0, animation.duration)
                    studio.scrubAudio(animation.time)
                    break
                case "audio": {
                    const dt = (point.x - drag.x) / pixelsPerSecond()
                    const track = studio.audio
                    if (track === null) {break}
                    if (drag.part === "slide") {
                        // the clip start snaps to beats of the timeline grid or frames
                        studio.setAudio({offset: animation.snap(drag.offset + drag.trimIn + dt) - drag.trimIn})
                    } else if (drag.part === "in") {
                        studio.setAudio({trimIn: clamp(drag.trimIn + dt, 0, drag.trimEnd - 0.05)})
                    } else if (drag.part === "fadeIn") {
                        studio.setAudio({fadeIn: clamp(drag.fadeIn + dt, 0, 30)})
                    } else if (drag.part === "fadeOut") {
                        studio.setAudio({fadeOut: clamp(drag.fadeOut - dt, 0, 30)})
                    } else {
                        studio.setAudio({trimOut: clamp(drag.trimEnd + dt, drag.trimIn + 0.05, track.duration)})
                    }
                    break
                }
                case "clip": {
                    const times = Array.from(drag.originals.values())
                    if (times.length === 0) {break}
                    // the whole stretch stays inside the timeline and lands on frames
                    const low = Math.min(...times), high = Math.max(...times)
                    const dt = clamp((point.x - drag.x) / pixelsPerSecond(), -low, animation.duration - high)
                    animation.transform(new Map(Array.from(drag.originals, ([id, time]) => [id, {time: animation.snap(time + dt)}])))
                    break
                }
                case "range": {
                    const at = xToTime(point.x)
                    if (drag.edge === "start") {animation.setRange(at, animation.end)} else {animation.setRange(animation.start, at)}
                    break
                }
                case "pan": {
                    const shift = (point.x - drag.x) / plotWidth() * (drag.end - drag.start)
                    viewStart = drag.start - shift
                    viewEnd = drag.end - shift
                    clampView()
                    redraw()
                    break
                }
                case "box":
                    drag.x2 = point.x
                    drag.y2 = point.y
                    redraw()
                    break
                case "move":
                    applyMove(point)
                    break
                case "scale":
                    applyScale(point)
                    break
                case "handle": {
                    const {channel, side, key: grabbed} = drag
                    // the key itself stays where it is, only its handle moves
                    const key = animation.keys(channel).find(other => other.id === grabbed.id) ?? grabbed
                    animation.setHandle(key.id, side, {
                        dt: xToTime(point.x) - key.time,
                        dv: yToValue(channel, point.y) - key.value
                    }, !event.altKey)
                    break
                }
            }
        }),
        Events.subscribe(canvas, "pointerup", () => {
            if (drag === null) {return}
            if ((drag.kind === "move" || drag.kind === "scale") && drag.modal) {return}
            const narrow = drag.kind === "move" && !press.moved ? press.narrow : null
            finishDrag(false)
            if (narrow !== null) {
                selection.clear()
                narrow.forEach(key => selection.add(key.id))
                update()
            }
        }),
        // a cancelled pointer (a system gesture, a lost window) must not leave a drag stuck to the mouse
        Events.subscribe(canvas, "lostpointercapture", () => {
            if (drag === null || ((drag.kind === "move" || drag.kind === "scale") && drag.modal)) {return}
            finishDrag(false)
        }),
        Events.subscribe(canvas, "pointerleave", () => {
            hoverRow = -1
            redraw()
        }),
        Events.subscribe(canvas, "contextmenu", Events.PreventDefault),
        Events.subscribe(canvas, "dblclick", event => {
            const point = local(event)
            if (point.y < Ruler) {
                animation.setRange(0, animation.duration)
                return
            }
            // a double-click on anything opens its settings in the inspector
            const row = rows()[rowAt(point.y)]
            if (row === undefined) {return}
            const hit = hitTest(point.x, point.y)
            if (row.kind === "layer") {Reveal.show({kind: "layer", index: row.index})}
            else if (row.kind === "audio") {Reveal.show({kind: "panel", name: "Audio"})}
            else if (row.kind === "picture") {Reveal.show({kind: "panel", name: "Picture"})}
            else if (row.kind === "channel") {Reveal.show({kind: "channel", channel: row.channel})}
            else if (hit.kind === "keys" && hit.keys.length > 0) {
                // a summary or group key: the channel of the first key under the pointer
                const id = hit.keys[0].id
                const channel = rowChannels(row).find(candidate => animation.keys(candidate).some(key => key.id === id))
                if (channel !== undefined) {Reveal.show({kind: "channel", channel})}
            } else if (row.kind === "group" && row.channels.length > 0) {Reveal.show({kind: "channel", channel: row.channels[0]})}
        }),
        Events.subscribe(canvas, "wheel", event => {
            event.preventDefault()
            const point = local(event)
            // lines or pages (Firefox, some mice) become pixels
            const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height() : 1
            const deltaX = event.deltaX * unit, deltaY = event.deltaY * unit
            // Ctrl or a trackpad pinch zooms time around the pointer; Shift or a sideways swipe pans;
            // otherwise the wheel scrolls the rows, except over the curves of the graph editor where it zooms
            const sideways = !event.ctrlKey && !event.metaKey && (event.shiftKey || Math.abs(deltaX) > Math.abs(deltaY))
            const zoom = !sideways && (event.ctrlKey || event.metaKey || (mode === "graph" && point.x >= Gutter && !event.altKey))
            const rowsScroll = !sideways && !zoom
            if (rowsScroll) {
                scroll = clamp(scroll + deltaY, 0, Math.max(0, contentHeight(rows()) - (height() - Ruler)))
                // the rows moved under a still pointer: the highlight follows them
                hoverRow = point.x < Gutter && point.y > Ruler ? rowAt(point.y) : -1
            } else if (zoom) {
                const at = xToTime(Math.max(Gutter, point.x))
                const factor = Math.exp(deltaY * 0.0015)
                const span = clamp((viewEnd - viewStart) * factor, 4 / animation.fps, 240)
                const ratio = (at - viewStart) / (viewEnd - viewStart)
                viewStart = at - span * ratio
                viewEnd = viewStart + span
            } else {
                const shift = (event.shiftKey ? deltaY || deltaX : deltaX) / plotWidth() * (viewEnd - viewStart)
                viewStart += shift
                viewEnd += shift
            }
            clampView()
            redraw()
        }, {passive: false}),
        Events.subscribe(resize, "dblclick", () => setMinimized(!section.classList.contains("minimized"))),
        Events.subscribe(resize, "pointerdown", event => {
            resize.setPointerCapture(event.pointerId)
            const startY = event.clientY
            const wasMinimized = section.classList.contains("minimized")
            const startHeight = wasMinimized ? 0 : view.clientHeight
            const move = (moveEvent: PointerEvent) => {
                const pulled = startHeight - (moveEvent.clientY - startY)
                // dragged nearly shut it minimises, pulled up again it opens
                if (pulled < 60) {
                    if (!section.classList.contains("minimized")) {setMinimized(true)}
                    return
                }
                if (section.classList.contains("minimized")) {setMinimized(false)}
                setEditorHeight(pulled)
                    }
            resize.addEventListener("pointermove", move)
            resize.addEventListener("pointerup", () => resize.removeEventListener("pointermove", move), {once: true})
        }),
        Events.subscribe(window, "keydown", event => {
            // keys inside an open dialog belong to the dialog
            if (studio.isBusy || isTyping(event.target) || document.querySelector("dialog[open]") !== null) {return}
            const command = event.ctrlKey || event.metaKey
            const onSlider = event.target instanceof HTMLInputElement && event.target.type === "range"
            if (command) {
                if (event.code === "KeyZ") {
                    event.preventDefault()
                    if (event.shiftKey) {studio.redo()} else {studio.undo()}
                } else if (event.code === "KeyY") {
                    event.preventDefault()
                    studio.redo()
                } else if (event.code === "KeyC" && selection.size > 0 && document.activeElement === canvas) {
                    clipboard = animation.copy(selection)
                    studio.showMessage(`Copied ${clipboard.length} key${clipboard.length === 1 ? "" : "s"}.`)
                } else if (event.code === "KeyV" && clipboard.length > 0 && document.activeElement === canvas) {
                    const ids = animation.paste(clipboard, animation.time)
                    selection.clear()
                    ids.forEach(id => selection.add(id))
                    update()
                } else if (event.code === "KeyA" && document.activeElement === canvas) {
                    event.preventDefault()
                    animation.allKeys().forEach(({key}) => selection.add(key.id))
                    update()
                }
                return
            }
            if (drag !== null && (drag.kind === "move" || drag.kind === "scale") && drag.modal) {
                if (event.code === "Enter") {finishDrag(false)}
                if (event.code === "Escape") {finishDrag(true)}
                return
            }
            const onCanvas = document.activeElement === canvas
            if (event.key === "?") {
                toggleHelp()
                return
            }
            if (event.code === "Escape" && !help.hidden) {
                toggleHelp()
                return
            }
            switch (event.code) {
                case "Space":
                    event.preventDefault()
                    studio.togglePlay()
                    break
                case "KeyJ":
                    studio.shuttle(-1)
                    break
                case "KeyK":
                    studio.shuttle(0)
                    break
                case "KeyL":
                    studio.shuttle(1)
                    break
                case "KeyI":
                    studio.keyAll()
                    break
                case "KeyM":
                    studio.toggleMarker(animation.snap(animation.time))
                    break
                case "BracketLeft":
                    setRangeEdge("start")
                    break
                case "BracketRight":
                    setRangeEdge("end")
                    break
                case "ArrowLeft":
                case "ArrowRight":
                    if (onSlider) {return}
                    event.preventDefault()
                    if (event.shiftKey) {
                        studio.setSpeed(0)
                        animation.time = event.code === "ArrowLeft" ? animation.start : animation.end
                    } else {
                        step(event.code === "ArrowLeft" ? -1 : 1)
                    }
                    break
                case "ArrowUp":
                case "ArrowDown":
                    if (onSlider) {return}
                    event.preventDefault()
                    jumpKey(event.code === "ArrowUp" ? 1 : -1)
                    break
                case "Delete":
                case "Backspace":
                case "KeyX":
                    if (onCanvas) {deleteSelected()}
                    break
                case "KeyG":
                    if (onCanvas) {startModal("move")}
                    break
                case "KeyS":
                    if (onCanvas) {startModal("scale")}
                    break
                case "KeyT":
                    if (onCanvas && selection.size > 0) {
                        // showPicker on a select is missing in older DOM typings
                        const picker = (interpolation as HTMLSelectElement & { showPicker?: () => void }).showPicker
                        try {picker === undefined ? interpolation.focus() : picker.call(interpolation)} catch (_) {interpolation.focus()}
                    }
                    break
                // Tab stays with the browser, so the keyboard can always leave the timeline
                case "KeyD":
                    if (onCanvas && !event.ctrlKey && !event.metaKey) {
                        event.preventDefault()
                        setMode(mode === "dope" ? "graph" : "dope")
                    }
                    break
                case "KeyN":
                    if (onCanvas && mode === "graph") {
                        normalize = !normalize
                        redraw()
                    }
                    break
                case "Home":
                    if (onCanvas) {frameAll()}
                    break
                case "Escape":
                    if (onCanvas) {
                        selection.clear()
                        update()
                    }
                    break
            }
        })
    )
    // the canvas draws with Geist once it has loaded
    document.fonts?.ready.then(() => redraw()).catch(() => {/* system font stays */})
    // a smaller window keeps the timeline toolbar on screen
    lifecycle.own(Events.subscribe(window, "resize", () => {
        const height = parseFloat(section.style.getPropertyValue("--editor-height")) || 200
        if (height > maxEditor()) {section.style.setProperty("--editor-height", `${maxEditor()}px`)}
    }))
    lifecycle.own(Events.subscribeAny(window, ThemeChanged, () => {
        themeCache = null
        redraw()
    }))
    const observer = new ResizeObserver(() => redraw())
    observer.observe(view)
    lifecycle.own({terminate: () => observer.disconnect()})
    update()
    frameAll()
    return section
}
