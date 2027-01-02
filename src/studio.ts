import {clamp, int, Notifier, Nullable, Observer, Subscription} from "@opendaw/lib-std"
import {Animation, Preset} from "@/animation"
import {AudioSettings, AudioTrack, DefaultAudio, normalizeLoudness, sanitizeAudio, toWav} from "@/audio"
import {Capture, Recording} from "@/capture"
import {History} from "@/history"
import {Looks} from "@/looks"
import {Crop, DefaultTiming, FullCrop, LayerTiming, Media, sanitizeTiming} from "@/media"
import {AudioTrackConfig, Container, MediaWriter} from "@/writer"
import {FrameArchive} from "@/archive"
import {GifLongSide, GifWriter} from "@/gif"
import {Defaults, NumberKey, NumberKeys, OverlayCount, overlayKey, Params, sanitize, shaken, Values} from "@/params"
import {DefaultText, drawText, renderText, sanitizeText, TextSpec, TextUnits} from "@/text"
import {modulate, Modulator, sanitizeModulators} from "@/modulate"
import {Fonts} from "@/fonts"
import {DeviceCanvas, DeviceFrame, DeviceFrames} from "@/device"
import {MediaStore, StoredFile} from "@/storage"
import {BlendMode, BlendModes, isDrawnReveal, Placement, Renderer, Slot, RevealDirection, RevealDirections} from "@/renderer"
import {drawShape, renderShape, sanitizeShape, ShapeKinds, ShapeSpec} from "@/shape"

export type VideoFormat = "mp4" | "mov" | "webm" | "gif" | "png"

export type OverlayState = {
    placement: Placement, visible: boolean, timing: LayerTiming, reveal: RevealDirection, blend: BlendMode,
    text: TextSpec | null, shape: ShapeSpec | null
}
const DefaultOverlay: Readonly<OverlayState> = {placement: "surface", visible: true, timing: {...DefaultTiming}, reveal: "left", blend: "normal", text: null, shape: null}
const sanitizeOverlay = (input: unknown): OverlayState => {
    const record = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>
    return {
        placement: record.placement === "screen" ? "screen" : "surface",
        visible: typeof record.visible === "boolean" ? record.visible : true,
        timing: sanitizeTiming(record.timing),
        reveal: RevealDirections.includes(record.reveal as RevealDirection) ? record.reveal as RevealDirection : "left",
        blend: BlendModes.some(([mode]) => mode === record.blend) ? record.blend as BlendMode : "normal",
        text: sanitizeText(record.text),
        shape: sanitizeShape(record.shape)
    }
}
const SettingsKey = "fakeShotsSettings"
const overlaySlot = (index: number) => `overlay${index + 1}` as `overlay${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8}`

export type LayerMove = "fadeIn" | "slideUp" | "slideDown" | "slideLeft" | "slideRight" | "pop" | "spin" | "wipe" | "fadeOut" | "wipeOut"
export const LayerMoves: ReadonlyArray<readonly [LayerMove, string]> = [
    ["fadeIn", "Fade in"], ["slideUp", "Slide up"], ["slideDown", "Slide down"], ["slideLeft", "Slide in from right"],
    ["slideRight", "Slide in from left"], ["pop", "Pop"], ["spin", "Spin in"], ["wipe", "Wipe in"],
    ["fadeOut", "Fade out"], ["wipeOut", "Wipe out"]
]

/** One-click camera moves, written as keys from the playhead to the end of the play range. */
export type Motion = "pushIn" | "pullOut" | "orbit" | "orbitFocus" | "dollyZoom" | "rackFocus" | "parallax" | "lightSweep"
    | "rimSweep" | "tiltReveal" | "flash" | "dip" | "whip" | "glitchHit" | "flareHit" | "blurHit" | "colorFlash" | "prismHit" | "pixelHit"
export const Motions: ReadonlyArray<readonly [Motion, string]> = [
    ["pushIn", "Push in"], ["pullOut", "Pull out"], ["orbit", "Orbit"], ["orbitFocus", "Orbit around focus"],
    ["dollyZoom", "Dolly zoom"], ["rackFocus", "Rack focus"], ["parallax", "Parallax slide"], ["lightSweep", "Light sweep"],
    ["rimSweep", "Rim light sweep"], ["tiltReveal", "Tilt reveal"]
]
/** Short accents at the playhead, for cuts between camera setups */
export const Transitions: ReadonlyArray<readonly [Motion, string]> = [
    ["flash", "Flash cut"], ["dip", "Dip to black"], ["whip", "Whip pan"], ["glitchHit", "Glitch hit"], ["flareHit", "Light flare"],
    ["blurHit", "Radial blur"], ["colorFlash", "Color flash"], ["prismHit", "Prism hit"], ["pixelHit", "Pixel burst"]
]
/** Ready-made animated titles: a look for the words and how they come in, added as a text layer at the playhead */
export type TitlePreset = "cinematic" | "typeOn" | "blurReveal" | "bigPop" | "neon" | "lowerThird"
export const TitlePresets: ReadonlyArray<readonly [TitlePreset, string]> = [
    ["cinematic", "Cinematic title"], ["typeOn", "Typed on"], ["blurReveal", "Blur reveal"],
    ["bigPop", "Big pop"], ["neon", "Neon glow"], ["lowerThird", "Lower third"]
]
const TitleLooks: Record<TitlePreset, { spec: Partial<TextSpec>, reveal: RevealDirection, move: LayerMove, y: number, size: number }> = {
    cinematic: {spec: {content: "YOUR PLUGIN", weight: 300, tracking: 0.35, glow: 0.3}, reveal: "letters", move: "wipe", y: 0.5, size: 0.55},
    typeOn: {spec: {content: "Now available", font: "Geist Mono", weight: 400, tracking: 0.05}, reveal: "letters", move: "wipe", y: 0.5, size: 0.45},
    blurReveal: {spec: {content: "Your plugin", weight: 600, shadow: 0.4}, reveal: "blur", move: "wipe", y: 0.5, size: 0.5},
    bigPop: {spec: {content: "OUT NOW", weight: 800, shadow: 0.6, tracking: -0.02}, reveal: "left", move: "pop", y: 0.5, size: 0.6},
    neon: {spec: {content: "Your plugin", weight: 600, glow: 0.9, color: "#9fe8ff"}, reveal: "words", move: "fadeIn", y: 0.5, size: 0.5},
    lowerThird: {spec: {content: "What it does, in one line", align: "left", weight: 400, shadow: 0.5}, reveal: "left", move: "slideRight", y: 0.82, size: 0.4}
}
type TransitionKind = "flash" | "dip" | "whip" | "glitchHit" | "flareHit" | "blurHit" | "colorFlash" | "prismHit" | "pixelHit"
const isTransition = (motion: Motion): motion is TransitionKind => Transitions.some(([kind]) => kind === motion)
/** The effect accents: which settings rise to which peak, how long before the playhead they start and how long they fade */
const Accents: Record<Exclude<TransitionKind, "flash" | "dip" | "whip">, { peaks: ReadonlyArray<readonly [NumberKey, number]>, lead: number, tail: number }> = {
    glitchHit: {peaks: [["glitch", 1]], lead: 0.05, tail: 0.25},
    flareHit: {peaks: [["streak", 1.6], ["leak", 0.7]], lead: 0.12, tail: 0.45},
    blurHit: {peaks: [["zblur", 0.9]], lead: 0.15, tail: 0.3},
    colorFlash: {peaks: [["leak", 1], ["flash", 0.35]], lead: 0.06, tail: 0.35},
    prismHit: {peaks: [["prism", 1], ["glitch", 0.3]], lead: 0.05, tail: 0.3},
    pixelHit: {peaks: [["pxl", 0.8]], lead: 0.08, tail: 0.25}
}

const ProjectType = "fake-shots-project"


/** What the stage and the controls share: the look, the layers, the timeline and what is going on. */
export class Studio {
    readonly params = new Params()
    readonly animation = new Animation()
    readonly looks = new Looks()
    readonly history: History

    readonly #message = new Notifier<string>()
    readonly #busy = new Notifier<boolean>()
    readonly #layout = new Notifier<number>()
    readonly #layers = new Notifier<this>()
    readonly #media: Record<Slot, Nullable<Media>> = {plugin: null, background: null}
    readonly #timing: Record<Slot, LayerTiming> = {plugin: {...DefaultTiming}, background: {...DefaultTiming}}
    readonly #state = new Notifier<this>()
    #audio: Nullable<AudioTrack> = null
    #audioSettings: AudioSettings = {...DefaultAudio}
    #audioContext: Nullable<AudioContext> = null
    #audioSource: Nullable<AudioBufferSourceNode> = null
    #recording: Nullable<Recording> = null
    #passesPerFrame: number = 1
    #lastFrame: number = 0
    #fillTipShown: boolean = false
    #snapBeats: boolean = false
    #modulators: Array<Modulator> = sanitizeModulators(null)
    #device: DeviceFrame = "none"
    readonly #deviceCanvas = new DeviceCanvas()
    #rampTable: Float64Array | null = null

    // text layers typing on by words or letters: a canvas each, redrawn when their Reveal changes
    readonly #textCanvases: Array<{ canvas: HTMLCanvasElement, progress: number }> =
        Array.from({length: OverlayCount}, () => ({canvas: document.createElement("canvas"), progress: Number.NaN}))
    readonly #overlays: Array<{ media: Nullable<Media>, state: OverlayState, file: Nullable<string> }> =
        Array.from({length: OverlayCount}, () => ({media: null, state: {...DefaultOverlay, timing: {...DefaultTiming}}, file: null}))
    // pictures, videos and music by id, so undo and redo bring back the exact file; only those the history still reaches are kept
    readonly #files = new Map<string, StoredFile>()
    readonly #fileIds: Record<Slot | "audio", Nullable<string>> = {plugin: null, background: null, audio: null}
    #fileCount: number = 0
    #selectedOverlay: number = -1
    #lastScrub: number = 0
    #markers: Array<number> = []
    #projectName: string = "Untitled shot"
    readonly #progress = new Notifier<number>()
    readonly #cropRequest = new Notifier<Slot>()
    #analyser: Nullable<AnalyserNode> = null
    #meterData: Nullable<Float32Array<ArrayBuffer>> = null

    #isBusy: boolean = false
    #isExporting: boolean = false
    #cancelled: boolean = false
    #ratio: number = 0
    #lastTick: number = 0
    #speed: number = 0
    #loop: boolean = true
    #autoKey: boolean = false
    #applying: boolean = false
    /** Settings changed by hand since the playhead last moved: re-evaluating the keys leaves them as they are */
    readonly #handEdited = new Set<NumberKey>()
    #previous: Values

    constructor(readonly canvas: HTMLCanvasElement, readonly renderer: Nullable<Renderer>) {
        this.#previous = {...this.params.values}
        this.#restoreSettings()
        this.history = new History(
            () => JSON.stringify({
                values: this.params.values, animation: this.animation.toJSON(), timing: this.#timing, audio: this.#audioSettings,
                overlays: this.#overlays.map(({state}) => state), markers: this.#markers,
                files: {...this.#fileIds, overlays: this.#overlays.map(({file}) => file)}, name: this.#projectName
            }),
            snapshot => {
                const data = JSON.parse(snapshot)
                this.#restore(data, true)
                // the name goes back too, so undoing a workflow build also takes back the name it gave the project
                if (typeof data.name === "string") {this.projectName = data.name}
            },
            steps => this.#keepFiles(steps))
        this.params.catchupAndSubscribe(() => renderer?.restart())
        this.params.subscribe(values => this.#onParams(values))
        // moving the playhead shows the animated look, edits in between stay until the next move
        this.animation.subscribeTime(time => {
            this.#handEdited.clear()
            this.#apply(time)
        })
        this.animation.subscribeChanges(() => {
            this.#rampTable = null
            // keying one setting must not throw away changes made by hand to other settings at this time
            if (!this.playing) {this.#apply(this.animation.time, this.#handEdited)}
            this.history.touch()
            this.#state.notify(this)
        })
    }

    // --- playback

    get playing(): boolean {return this.#speed !== 0}
    /** Playback speed, negative plays backwards, zero is stopped. */
    get speed(): number {return this.#speed}
    get loop(): boolean {return this.#loop}
    set loop(value: boolean) {
        this.#loop = value
        this.#state.notify(this)
    }
    get autoKey(): boolean {return this.#autoKey}
    set autoKey(value: boolean) {
        this.#autoKey = value
        this.#state.notify(this)
    }

    subscribeState(observer: Observer<this>): Subscription {return this.#state.subscribe(observer)}

    setSpeed(speed: number): void {
        const {animation} = this
        if (speed > 0 && animation.time >= animation.end - 1e-6) {animation.time = animation.start}
        if (speed < 0 && animation.time <= animation.start + 1e-6) {animation.time = animation.end}
        this.#speed = speed
        this.#lastTick = performance.now()
        if (speed === 0) {this.#apply(animation.time)}
        // the music plays along at normal speed only, shuttling is silent
        if (speed === 1) {this.#startAudio()} else {this.#stopAudio()}
        this.#state.notify(this)
    }

    togglePlay(): void {this.setSpeed(this.playing ? 0 : 1)}

    /** J/K/L: each press of J or L doubles the speed in its direction, K stops. */
    shuttle(direction: -1 | 0 | 1): void {
        if (direction === 0) {return this.setSpeed(0)}
        const speed = this.#speed
        this.setSpeed(Math.sign(speed) === direction ? clamp(speed * 2, -8, 8) : direction)
    }

    // --- keys

    /**
     * Where a key for a channel goes when set at the playhead: with a speed ramp the look shown there comes
     * from a different moment of the keys, so the key goes to that moment and lands where you see it.
     */
    keyTime(channel: NumberKey): number {
        const time = this.animation.time
        return channel === "tspeed" || channel === "vol" ? time : this.sceneTime(time)
    }

    #setKeysAtPlayhead(entries: ReadonlyArray<readonly [NumberKey, number]>): void {
        entries.forEach(([channel]) => this.#handEdited.delete(channel))
        const groups = new Map<number, Array<readonly [NumberKey, number]>>()
        for (const entry of entries) {
            const at = this.keyTime(entry[0])
            groups.set(at, [...(groups.get(at) ?? []), entry])
        }
        for (const [at, group] of groups) {this.animation.setKeys(group, at)}
    }

    /**
     * Keys the settings that matter at the playhead: the ones already animated and the ones changed from their
     * starting value. Untouched settings get no keys, so the timeline stays readable. One press is one undo step.
     */
    keyAll(): void {
        this.history.commit()
        this.#tipFill()
        const values = this.params.values
        const animated = new Set<NumberKey>(this.animation.animatedKeys)
        const channels = NumberKeys.filter(key => animated.has(key) || Math.abs(values[key] - Defaults[key]) > 1e-6)
        if (channels.length === 0) {
            this.showMessage("Nothing to key yet: change a setting first.")
            return
        }
        this.#setKeysAtPlayhead(channels.map(key => [key, values[key]] as const))
        this.history.commit()
        this.showMessage(`Keyed ${channels.length} setting${channels.length === 1 ? "" : "s"} at the playhead. Ctrl + Z undoes it.`)
    }

    /** Removes every key of the project, as one undo step */
    clearKeys(): void {
        const ids = new Set(this.animation.allKeys().map(({key}) => key.id))
        if (ids.size === 0) {
            this.showMessage("There are no keys to delete.")
            return
        }
        this.history.commit()
        this.animation.removeKeys(ids)
        this.history.commit()
        this.showMessage(`Deleted ${ids.size} key${ids.size === 1 ? "" : "s"}. Ctrl + Z brings them back.`)
    }

    /** Keys the given numbers, or removes their keys if they all have one at the playhead. */
    toggleKeys(channels: ReadonlyArray<NumberKey>): void {
        const {animation, params} = this
        this.#tipFill()
        // its own undo step, not merged with the edit just before it
        this.history.commit()
        const existing = channels.map(channel => animation.keyAt(channel, this.keyTime(channel)))
        if (existing.every(key => key !== null)) {
            animation.removeKeys(new Set(existing.map(key => key!.id)))
        } else {
            this.#setKeysAtPlayhead(channels.map(channel => [channel, params.values[channel]] as const))
        }
        this.history.commit()
    }

    /** True if a number differs from what its keys say at the playhead, so keying it would change something. */
    isChanged(channel: NumberKey): boolean {
        const time = this.animation.time
        const value = this.animation.valueAt(channel, channel === "tspeed" || channel === "vol" ? time : this.sceneTime(time))
        return value !== null && Math.abs(value - this.params.values[channel]) > 1e-6
    }

    get hasUnkeyedChanges(): boolean {return this.animation.animatedKeys.some(channel => this.isChanged(channel))}

    applyMotion(motion: Motion): void {
        this.history.commit()
        if (isTransition(motion)) {
            this.#applyTransition(motion)
            this.history.commit()
            return
        }
        this.#tipFill()
        const {animation, params} = this
        const values = params.values
        let from = animation.snap(animation.time)
        const to = animation.end
        if (to - from < 0.5) {from = animation.start}
        const moves: Array<readonly [NumberKey, number, number]> = []
        const angle = (value: number) => clamp(value, -65, 65)
        switch (motion) {
            case "pushIn":
                moves.push(["zoom", values.zoom, clamp(values.zoom * 1.5, 0.25, 6)])
                break
            case "pullOut":
                moves.push(["zoom", clamp(values.zoom * 1.5, 0.25, 6), values.zoom])
                break
            case "orbit":
                moves.push(["yaw", angle(values.yaw - 18), angle(values.yaw + 18)])
                break
            case "rackFocus": {
                const target = values.fx < 0.5 ? values.fx + 0.4 : values.fx - 0.4
                moves.push(["fx", values.fx, target], ["fy", values.fy, values.fy])
                break
            }
            case "parallax":
                moves.push(["x", values.x - 0.08, values.x + 0.08], ["yaw", angle(values.yaw - 6), angle(values.yaw + 6)])
                if (values.bgPar < 0.6) {params.update({bgPar: 0.6})}
                break
            case "lightSweep":
                moves.push(["lx", -0.1, 1.1])
                break
            case "orbitFocus":
                // looking at the focus point, so the turn circles around it
                moves.push(["x", values.fx, values.fx], ["y", values.fy, values.fy], ["yaw", angle(values.yaw - 25), angle(values.yaw + 25)])
                break
            case "dollyZoom":
                // the picture keeps its size while the perspective stretches: the Vertigo effect
                moves.push(["fov", 14, 62])
                break
            case "rimSweep":
                moves.push(["rimx", -0.1, 1.1])
                if (values.rimpow < 0.5) {params.update({rimpow: 1.2})}
                break
            case "tiltReveal":
                moves.push(["pitch", angle(values.pitch - 18), values.pitch], ["zoom", values.zoom * 0.85, values.zoom])
                break
        }
        animation.setKeys(moves.map(([channel, start]) => [channel, start] as const), from)
        animation.setKeys(moves.map(([channel, , end]) => [channel, end] as const), to)
        const preset: Preset = motion === "rackFocus" ? "cubic" : motion === "lightSweep" || motion === "orbit" ? "sine" : "easeInOut"
        const ids = new Set(moves.map(([channel]) => animation.keyAt(channel, from)?.id ?? -1))
        animation.applyPreset(ids, preset)
        animation.time = from
        this.history.commit()
        if (!this.params.values.fill) {
            this.showMessage(`${Motions.find(([kind]) => kind === motion)?.[1]} keyed from ${from.toFixed(2)} s to ${to.toFixed(2)} s.`)
        }
    }

    /** A quick accent centred on the playhead: hides a cut between two camera setups keyed with Constant */
    #applyTransition(kind: TransitionKind): void {
        const {animation, params} = this
        const at = animation.snap(animation.time)
        const clampTime = (time: number) => animation.snap(Math.max(0, Math.min(animation.duration, time)))
        if (kind !== "flash" && kind !== "dip" && kind !== "whip") {
            // the setting rises to its peak at the playhead and falls back to what it was, so the look around it is kept
            const {peaks, lead, tail} = Accents[kind]
            const base = peaks.map(([channel]) => [channel, params.values[channel]] as const)
            animation.setKeys(base, clampTime(at - lead))
            animation.setKeys(peaks.map(([channel, peak]) => [channel, Math.max(peak, params.values[channel])] as const), at)
            animation.setKeys(base, clampTime(at + tail))
            this.showMessage(`${Transitions.find(([id]) => id === kind)?.[1]} keyed around ${at.toFixed(2)} s.`)
            return
        }
        if (kind === "whip") {
            const {yaw, x} = params.values
            animation.setKeys([["yaw", yaw], ["x", x]], clampTime(at - 0.15))
            animation.setKeys([["yaw", Math.max(-65, Math.min(65, yaw + 30))], ["x", x + 0.25]], at)
            animation.setKeys([["yaw", yaw], ["x", x]], clampTime(at + 0.15))
            this.showMessage("Whip pan keyed around the playhead. Render with motion blur on for the smear.")
            return
        }
        const channel = kind === "flash" ? "flash" : "dip"
        const lead = kind === "flash" ? 0.08 : 0.3, tail = kind === "flash" ? 0.3 : 0.3
        animation.setKeys([[channel, 0]], clampTime(at - lead))
        animation.setKeys([[channel, 1]], at)
        animation.setKeys([[channel, 0]], clampTime(at + tail))
        this.showMessage(`${kind === "flash" ? "Flash" : "Dip to black"} keyed around ${at.toFixed(2)} s. Cut the camera here with Constant keys.`)
    }

    /** Once per visit: filling the frame fights big camera moves, a background is the better way. */
    #tipFill(): void {
        if (this.#fillTipShown || !this.params.values.fill) {return}
        this.#fillTipShown = true
        this.showMessage("Tip: “Always fill the frame” holds the picture against its edges and can swallow camera moves. " +
            "For orbits and big turns, switch it off and add a background.")
    }

    /** Starts over: no keys, the default look, no background or music, the example picture. Saved looks stay. */
    async newProject(): Promise<void> {
        if (this.#isBusy) {return}
        this.#workflow = null
        this.setSpeed(0)
        this.history.commit()
        this.#applying = true
        try {
            this.animation.load({duration: 6, fps: this.animation.fps, start: 0, end: 6, channels: {}})
            this.params.update({...Defaults})
            this.#timing.plugin = {...DefaultTiming}
            this.#timing.background = {...DefaultTiming}
            this.#audioSettings = {...DefaultAudio}
            this.#markers = []
            this.#projectName = "Untitled shot"
            this.#device = "none"
        } finally {
            this.#applying = false
        }
        this.#previous = {...this.params.values}
        this.animation.time = 0
        this.removeBackground()
        this.removeAudio()
        for (let index = 0; index < OverlayCount; index++) {
            this.removeOverlay(index)
            this.#overlays[index].state = {...DefaultOverlay, timing: {...DefaultTiming}}
        }
        // starts empty: the stage asks for your own screenshot. The screen clears first;
        // forgetting the stored file can wait behind a large video still being saved
        this.#media.plugin?.dispose()
        this.#media.plugin = null
        this.#fileIds.plugin = null
        this.renderer?.clearImage()
        this.renderer?.restart()
        this.#layers.notify(this)
        void MediaStore.remove("plugin")
        this.history.commit()
        this.#saveSettings()
        this.showMessage("New project. Your saved looks are kept, Ctrl + Z brings the keys back.")
    }

    /**
     * Everything back to a first visit: a new project, no wiggles or music modulation, and every file this browser
     * kept for the project deleted. Your brand kit, saved looks and loaded fonts stay.
     */
    async clearEverything(): Promise<void> {
        await this.newProject()
        this.#modulators = sanitizeModulators([])
        this.#workflow = null
        for (const slot of ["plugin", "background", "audio", "overlay1", "overlay2", "overlay3", "overlay4", "overlay5"] as const) {
            void MediaStore.remove(slot)
        }
        this.#saveSettings()
        this.#state.notify(this)
        this.showMessage("Everything is cleared.")
    }

    undo(): void {
        if (!this.history.undo()) {this.showMessage("Nothing to undo.")}
    }

    redo(): void {
        if (!this.history.redo()) {this.showMessage("Nothing to redo.")}
    }

    // --- markers and the project name

    get markers(): ReadonlyArray<number> {return this.#markers}

    /** Adds a marker at a time, or removes the one already there. Markers are beats to cut on, notes for the edit. */
    toggleMarker(time: number): void {
        const frame = 0.5 / this.animation.fps
        const existing = this.#markers.findIndex(marker => Math.abs(marker - time) < frame)
        if (existing >= 0) {this.#markers.splice(existing, 1)} else {this.#markers.push(time)}
        this.#markers.sort((a, b) => a - b)
        this.history.touch()
        this.#saveSettings()
        this.#state.notify(this)
    }

    clearMarkers(): void {
        this.#markers = []
        this.history.touch()
        this.#saveSettings()
        this.#state.notify(this)
    }

    static #sanitizeMarkers(input: unknown): Array<number> {
        return Array.isArray(input)
            ? input.filter((value): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 600)
                .slice(0, 500).sort((a, b) => a - b)
            : []
    }

    get projectName(): string {return this.#projectName}
    set projectName(value: string) {
        const name = value.trim().slice(0, 80)
        this.#projectName = name === "" ? "Untitled shot" : name
        this.#saveSettings()
        this.#state.notify(this)
    }

    /** A file name from the project name: letters, digits and dashes */
    get fileStem(): string {
        const stem = this.#projectName.normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/\s+/g, "-").toLowerCase()
        return stem === "" ? "shot" : stem
    }

    /** Export progress from 0 to 1 while a video renders */
    subscribeProgress(observer: Observer<number>): Subscription {return this.#progress.subscribe(observer)}

    /** The loudest sample of the music just played, 0 to 1, for the level meter */
    meterLevel(): number {
        const analyser = this.#analyser
        if (analyser === null || !this.playing) {return 0}
        const data = this.#meterData ??= new Float32Array(analyser.fftSize)
        analyser.getFloatTimeDomainData(data)
        let peak = 0
        for (let index = 0; index < data.length; index++) {
            const value = Math.abs(data[index])
            if (value > peak) {peak = value}
        }
        return peak
    }

    // --- audio

    get audio(): Nullable<AudioTrack> {return this.#audio}
    get snapBeats(): boolean {return this.#snapBeats && this.#audio?.beats != null}
    set snapBeats(value: boolean) {
        this.#snapBeats = value
        this.#state.notify(this)
    }

    /** The volume at a timeline time, from its keys or the slider */
    audioLevel(time: number): number {
        return this.animation.valueAt("vol", time) ?? this.params.values.vol
    }

    /** Beat times on the timeline, with true for the first beat of a bar. */
    beatsBetween(from: number, to: number): Array<[number, boolean]> {
        return this.#audio?.beatsBetween(this.#audioSettings, from, to) ?? []
    }

    /** The nearest beat within a tolerance when snapping to beats is on, else the nearest frame. */
    snapTime(time: number, tolerance: number): number {
        if (this.snapBeats) {
            const beats = this.beatsBetween(time - tolerance, time + tolerance)
            let best: Nullable<number> = null
            for (const [beat] of beats) {
                if (best === null || Math.abs(beat - time) < Math.abs(best - time)) {best = beat}
            }
            if (best !== null) {return best}
        }
        return this.animation.snap(time)
    }

    /** Plays a short bite at the playhead while scrubbing, at most every 60 ms. */
    scrubAudio(time: number): void {
        const track = this.#audio
        const now = performance.now()
        if (track === null || this.#audioSettings.muted || this.playing || now - this.#lastScrub < 60) {return}
        this.#lastScrub = now
        const context = this.#context()
        context.resume().catch(() => {/* resumes on the next click */})
        track.scrub(context, this.#audioSettings, time, this.audioLevel(time))
    }

    /** Sets the length and range to the trimmed music. */
    fitToMusic(): void {
        const track = this.#audio
        if (track === null) {return}
        const [clipStart, clipEnd] = track.clip(this.#audioSettings)
        const end = Number.isFinite(clipEnd) ? clipEnd : clipStart + track.trimEnd(this.#audioSettings) - this.#audioSettings.trimIn
        this.animation.duration = Math.min(120, Math.max(0.5, end))
        this.animation.setRange(Math.max(0, clipStart), this.animation.duration)
        this.showMessage(`Length set to the music: ${this.animation.duration.toFixed(2)} s.`)
    }

    /** Rounds the play range to whole bars of four beats, so the clip ends on the beat. */
    roundToBars(): void {
        const beats = this.#audio?.beats
        if (beats === null || beats === undefined) {
            this.showMessage("No tempo found in this music.")
            return
        }
        const {animation} = this
        const bar = beats.period * 4
        const starts = this.beatsBetween(animation.start - bar, animation.start + bar).filter(([, downbeat]) => downbeat)
        const start = starts.length === 0 ? animation.start
            : starts.reduce((best, [time]) => Math.abs(time - animation.start) < Math.abs(best - animation.start) ? time : best, starts[0][0])
        const bars = Math.max(1, Math.round((animation.end - start) / bar))
        const end = start + bars * bar
        if (end > animation.duration) {animation.duration = Math.min(120, end)}
        animation.setRange(Math.max(0, start), end)
        this.showMessage(`Range set to ${bars} bar${bars === 1 ? "" : "s"} at ≈ ${Math.round(beats.bpm)} BPM.`)
    }
    get audioSettings(): Readonly<AudioSettings> {return this.#audioSettings}

    async loadAudio(file: File | undefined, quiet: boolean = false): Promise<boolean> {
        if (file === undefined || this.#isBusy) {return false}
        try {
            if (!quiet) {this.showMessage("Loading audio")}
            const track = await AudioTrack.fromBlob(file, file.name, this.#context())
            this.#stopAudio()
            this.#audio = track
            MediaStore.save("audio", {blob: file, name: file.name})
            this.#fileIds.audio = this.#addFile({blob: file, name: file.name})
            this.history.touch()
            if (!quiet) {this.showMessage("")}
            this.#layers.notify(this)
            this.#state.notify(this)
            if (this.playing) {this.#startAudio()}
            return true
        } catch (reason) {
            // quiet: probing a video for sound, a video without sound is no error
            if (!quiet) {
                console.warn(reason)
                this.showMessage("That audio file could not be loaded. Try MP3, WAV, M4A or OGG.")
            }
            return false
        }
    }

    /** The picture is a video: its sound becomes the music track, in sync with it */
    async useVideoSound(): Promise<boolean> {
        const stored = await MediaStore.load("plugin")
        const media = this.#media.plugin
        if (stored === null || media === null || !media.isAnimated) {
            this.showMessage("The picture is not a video, so it has no sound to use.")
            return false
        }
        const used = await this.#loadVideoSound(new File([stored.blob], stored.name, {type: stored.blob.type}))
        this.showMessage(used ? `The sound of ${stored.name} is the music track now.` : `${stored.name} has no sound.`)
        return used
    }

    /** Loads a video's own sound as the music, placed, trimmed and looped like the video so both stay together */
    async #loadVideoSound(file: File): Promise<boolean> {
        if (!await this.loadAudio(file, true)) {return false}
        const timing = this.#timing.plugin
        this.setAudio({...DefaultAudio, offset: timing.offset, trimIn: timing.trimIn, trimOut: timing.trimOut, loop: timing.loop})
        return true
    }

    /** True when the music is the sound of the video that is the picture */
    get audioIsVideoSound(): boolean {
        const media = this.#media.plugin
        return this.#audio !== null && media !== null && media.isAnimated && this.#audio.name === media.name
    }

    /** Plays or mutes the video's own sound; turning it on loads it when other music, or none, is there */
    async setVideoSound(on: boolean): Promise<void> {
        if (!on) {
            if (this.audioIsVideoSound) {this.setAudio({muted: true})}
            return
        }
        if (this.audioIsVideoSound) {this.setAudio({muted: false})} else {await this.useVideoSound()}
    }

    removeAudio(): void {
        this.#stopAudio()
        this.#audio = null
        this.#fileIds.audio = null
        MediaStore.remove("audio")
        this.history.touch()
        this.#layers.notify(this)
        this.#state.notify(this)
    }

    setAudio(settings: Partial<AudioSettings>): void {
        this.#audioSettings = sanitizeAudio({...this.#audioSettings, ...settings})
        if (this.playing) {this.#startAudio()}
        this.history.touch()
        this.#saveSettings()
        this.#layers.notify(this)
        this.#state.notify(this)
    }

    #context(): AudioContext {
        if (this.#audioContext === null) {
            const context = this.#audioContext = new AudioContext()
            const analyser = this.#analyser = context.createAnalyser()
            analyser.fftSize = 2048
            analyser.connect(context.destination)
        }
        return this.#audioContext
    }

    #startAudio(): void {
        this.#stopAudio()
        const track = this.#audio
        if (track === null || this.#audioSettings.muted || this.#speed !== 1) {return}
        const context = this.#context()
        context.resume().catch(() => {/* resumes on the next click */})
        const {animation} = this
        this.#audioSource = track.schedule(context, this.#audioSettings, animation.time, context.currentTime + 0.02,
            {start: animation.start, end: animation.end}, time => this.audioLevel(time), this.#analyser ?? undefined)
    }

    #stopAudio(): void {
        try {this.#audioSource?.stop()} catch (_) {/* not started yet */}
        this.#audioSource?.disconnect()
        this.#audioSource = null
    }

    // --- settings between visits: layer timing, music placement and layer placement

    #settingsTimeout: ReturnType<typeof setTimeout> | undefined

    #saveSettings(): void {
        clearTimeout(this.#settingsTimeout)
        this.#settingsTimeout = setTimeout(() => {
            try {
                localStorage.setItem(SettingsKey, JSON.stringify({
                    timing: this.#timing, audio: this.#audioSettings, overlays: this.#overlays.map(({state}) => state),
                    markers: this.#markers, name: this.#projectName, modulators: this.#modulators, device: this.#device
                }))
            } catch (_) {/* storage is optional */}
        }, 300)
    }

    #restoreSettings(): void {
        try {
            const data = JSON.parse(localStorage.getItem(SettingsKey) ?? "null")
            if (typeof data !== "object" || data === null) {return}
            const timing = (data.timing ?? {}) as Record<string, unknown>
            this.#timing.plugin = sanitizeTiming(timing.plugin)
            this.#timing.background = sanitizeTiming(timing.background)
            this.#audioSettings = sanitizeAudio(data.audio)
            const overlays = Array.isArray(data.overlays) ? data.overlays : []
            this.#overlays.forEach((slot, index) => slot.state = sanitizeOverlay(overlays[index]))
            this.#markers = Studio.#sanitizeMarkers(data.markers)
            this.#modulators = sanitizeModulators(data.modulators)
            if (DeviceFrames.some(([frame]) => frame === data.device)) {this.#device = data.device}
            if (typeof data.name === "string" && data.name.trim() !== "") {this.#projectName = data.name.slice(0, 80)}
        } catch (_) {/* storage is optional */}
    }

    // --- layers on top

    overlay(index: number): Readonly<{ media: Nullable<Media>, state: Readonly<OverlayState> }> {return this.#overlays[index]}
    get selectedOverlay(): number {return this.#selectedOverlay}
    get freeOverlay(): number {return this.#overlays.findIndex(({media}) => media === null)}

    selectOverlay(index: number): void {
        this.#selectedOverlay = index
        this.#layers.notify(this)
    }

    /** Adds a picture or video on top, into the given layer or the first free one. */
    async loadOverlay(file: File | undefined, index: number = this.freeOverlay): Promise<void> {
        if (file === undefined || this.#isBusy) {return}
        if (index < 0) {
            this.showMessage(`All ${OverlayCount} layers are in use, remove one first.`)
            return
        }
        if (!file.type.startsWith("image/") && !file.type.startsWith("video/") && !/\.(mp4|m4v|mov|webm)$/i.test(file.name)) {
            this.showMessage("Use an image (PNG, JPG, WebP, GIF) or a video (MP4, WebM).")
            return
        }
        // a picture replaces any text that was in this layer
        const before = this.#overlays[index].state
        this.#overlays[index].state = {...before, text: null, shape: null, reveal: isDrawnReveal(before.reveal) ? "left" : before.reveal}
        await this.#loadOverlay(index, file, file.name, true)
    }

    async #loadOverlay(index: number, blob: Blob, name: string, store: boolean, keepPlacement: boolean = false): Promise<void> {
        try {
            const slot = this.#overlays[index]
            const {text, shape} = slot.state
            const media = await Media.fromBlob(blob, name)
            // an undo or a move while it loaded: the layer is not this one anymore
            if (this.#overlays[index] !== slot || slot.state.text !== text || slot.state.shape !== shape) {
                media.dispose()
                return
            }
            slot.media?.dispose()
            slot.media = media
            // text and shapes are drawn again from their settings, pictures and videos are kept by file
            if (text !== null || shape !== null) {slot.file = null} else if (store) {slot.file = this.#addFile({blob, name})}
            media.timing = slot.state.timing
            if (media.shortened) {this.showMessage(`${name} is too long to keep every frame in memory, it plays the first ${media.duration.toFixed(1)} s.`)}
            if (store) {MediaStore.save(overlaySlot(index), {blob, name})}
            if (store && !keepPlacement) {
                // a fresh layer starts fully visible, each in its own spot so stacked layers do not hide each other
                const [x, y] = ([[0.5, 0.5], [0.34, 0.36], [0.66, 0.36], [0.34, 0.64], [0.66, 0.64], [0.5, 0.3], [0.5, 0.7], [0.5, 0.5]] as const)[index] ?? [0.5, 0.5]
                this.params.update({
                    [overlayKey(index, "x")]: x, [overlayKey(index, "y")]: y,
                    [overlayKey(index, "s")]: 0.3, [overlayKey(index, "r")]: 0, [overlayKey(index, "a")]: 1,
                    [overlayKey(index, "w")]: 1
                })
                this.#selectedOverlay = index
            }
            this.#layers.notify(this)
            this.renderer?.restart()
        } catch (reason) {
            console.warn(reason)
            this.showMessage("That file could not be loaded as a layer.")
        }
    }

    removeOverlay(index: number): void {
        const slot = this.#overlays[index]
        slot.media?.dispose()
        slot.media = null
        slot.file = null
        slot.state = {...slot.state, text: null, shape: null, reveal: "left", blend: "normal"}
        this.renderer?.clearOverlay(index)
        MediaStore.remove(overlaySlot(index))
        if (this.#selectedOverlay === index) {this.#selectedOverlay = -1}
        this.history.touch()
        this.#layers.notify(this)
    }

    /** A small JPEG of the current picture, for saved looks; drawn in the same task as the render */
    thumbnail(): string | null {
        const renderer = this.renderer
        if (renderer === null || !renderer.hasImage) {return null}
        renderer.time = this.animation.time
        renderer.render(this.#finalAt(this.params.values, this.animation.time))
        const canvas = document.createElement("canvas")
        canvas.width = 192
        canvas.height = Math.max(1, Math.round(192 * this.canvas.height / Math.max(1, this.canvas.width)))
        const context = canvas.getContext("2d")
        if (context === null) {return null}
        context.drawImage(this.canvas, 0, 0, canvas.width, canvas.height)
        return canvas.toDataURL("image/jpeg", 0.72)
    }

    // --- a device around the picture

    get device(): DeviceFrame {return this.#device}
    set device(value: DeviceFrame) {
        this.#device = DeviceFrames.some(([frame]) => frame === value) ? value : "none"
        this.#media.plugin?.invalidate()
        this.renderer?.restart()
        this.#saveSettings()
        this.#state.notify(this)
    }

    /** The picture goes to the renderer inside its device frame, when one is chosen */
    #setSource(renderer: Renderer, slot: Slot, source: TexImageSource, width: number, height: number): void {
        if (slot === "plugin" && this.#device !== "none") {
            const [w, h] = this.#deviceCanvas.draw(this.#device, source, width, height)
            renderer.setSource(slot, this.#deviceCanvas.canvas, w, h)
            return
        }
        renderer.setSource(slot, source, width, height)
    }

    // --- what moves by itself: wiggles, the music, the speed ramp

    get modulators(): ReadonlyArray<Readonly<Modulator>> {return this.#modulators}

    setModulator(index: number, change: Partial<Modulator>): void {
        this.#modulators[index] = sanitizeModulators(this.#modulators.map((entry, at) => at === index ? {...entry, ...change} : entry))[index]
        this.renderer?.restart()
        this.#saveSettings()
        this.#state.notify(this)
    }

    get hasModulation(): boolean {return this.#modulators.some(({target, amount}) => target !== "" && amount > 0)}

    /** How loud the music is at a timeline time, 0 to 1, rising at once and falling over a fifth of a second */
    musicLevel(time: number): number {
        const track = this.#audio
        if (track === null || this.#audioSettings.muted) {return 0}
        const peak = track.loudest
        if (peak <= 0) {return 0}
        let level = 0
        for (let back = 0; back <= 0.2; back += 0.01) {
            level = Math.max(level, track.peakAt(this.#audioSettings, time - back) * Math.exp(-back / 0.08))
        }
        return Math.min(1, level / peak)
    }

    /**
     * The timeline time the keys are read at: a speed ramp below one slows the camera into slow motion,
     * above one speeds it up. It is the running total of the speed, so slowing down never jumps.
     */
    sceneTime(time: number): number {
        const {animation} = this
        if (!animation.isAnimated("tspeed")) {return this.params.values.tspeed === 1 ? time : time * this.params.values.tspeed}
        const step = 1 / 240
        if (this.#rampTable === null) {
            const count = Math.ceil(animation.duration / step) + 2
            const table = new Float64Array(count)
            for (let index = 1; index < count; index++) {
                const speed = animation.valueAt("tspeed", (index - 0.5) * step) ?? 1
                table[index] = table[index - 1] + Math.max(0.01, speed) * step
            }
            this.#rampTable = table
        }
        const table = this.#rampTable
        const at = Math.max(0, time / step), index = Math.min(table.length - 2, Math.floor(at))
        return table[index] + (table[index + 1] - table[index]) * (at - index)
    }

    /** The keyed look at a timeline time, through the speed ramp; volume and the ramp itself run in real time */
    keyedAt(base: Readonly<Values>, time: number): Values {
        const values = this.animation.valuesAt(base, this.sceneTime(time))
        for (const channel of ["tspeed", "vol"] as const) {
            const value = this.animation.valueAt(channel, time)
            if (value !== null) {values[channel] = value}
        }
        return values
    }

    /** What the camera finally sees: the keyed look plus shake, wiggles and the music */
    #finalAt(values: Readonly<Values>, time: number): Readonly<Values> {
        return shaken(modulate(values, this.#modulators, time, at => this.musicLevel(at)), time)
    }

    /** Draws a text layer partly typed on when its Reveal goes by words or letters */
    #typeText(renderer: Renderer, index: number, values: Readonly<Values>): void {
        const {media, state} = this.#overlays[index]
        if (media === null || !isDrawnReveal(state.reveal)) {return}
        const text = state.text, shape = state.shape
        if (text === null && shape === null) {return}
        const slot = this.#textCanvases[index]
        const progress = Math.max(0, Math.min(1, values[overlayKey(index, "w")]))
        if (Math.abs(progress - slot.progress) < 1e-4) {return}
        slot.progress = progress
        if (shape !== null) {
            drawShape(slot.canvas, shape, state.reveal === "draw" ? progress : 1)
        } else if (text !== null && state.reveal !== "draw") {
            drawText(slot.canvas, text, progress, state.reveal as TextUnits)
        } else {return}
        renderer.setOverlay(index, slot.canvas, slot.canvas.width, slot.canvas.height)
    }

    /**
     * Moves a layer one step forward (towards the front) or backward, past the next layer in use.
     * Everything travels with it: picture, text, timing, its settings and their keys.
     */
    async reorderOverlay(index: number, direction: 1 | -1): Promise<void> {
        let other = index + direction
        while (other >= 0 && other < OverlayCount && this.#overlays[other].media === null) {other += direction}
        if (other < 0 || other >= OverlayCount || this.#overlays[index].media === null) {return}
        const a = this.#overlays[index], b = this.#overlays[other]
        this.#overlays[index] = b
        this.#overlays[other] = a
        const params: Array<"x" | "y" | "s" | "r" | "a" | "w" | "b"> = ["x", "y", "s", "r", "a", "w", "b"]
        const values = this.params.values
        const update: Partial<Values> = {}
        for (const param of params) {
            update[overlayKey(index, param)] = values[overlayKey(other, param)]
            update[overlayKey(other, param)] = values[overlayKey(index, param)]
        }
        this.#applying = true
        try {this.params.update(update)} finally {this.#applying = false}
        this.animation.swapChannels(params.map(param => [overlayKey(index, param), overlayKey(other, param)] as const))
        const canvases = this.#textCanvases
        ;[canvases[index], canvases[other]] = [canvases[other], canvases[index]]
        canvases[index].progress = Number.NaN
        canvases[other].progress = Number.NaN
        // the pictures go back to the graphics card in their new places
        for (const slot of [index, other]) {
            const {media, state} = this.#overlays[slot]
            if (media === null) {this.renderer?.clearOverlay(slot)} else {media.invalidate()}
            this.renderer?.setOverlayState(slot, state.placement, state.visible, state.reveal, state.blend)
        }
        if (this.#selectedOverlay === index) {this.#selectedOverlay = other}
        else if (this.#selectedOverlay === other) {this.#selectedOverlay = index}
        this.renderer?.restart()
        this.history.touch()
        this.#saveSettings()
        this.#layers.notify(this)
        // stored files follow, so a reload keeps the new order
        const [storedA, storedB] = await Promise.all([MediaStore.load(overlaySlot(index)), MediaStore.load(overlaySlot(other))])
        if (storedB !== null) {await MediaStore.save(overlaySlot(index), storedB)} else {await MediaStore.remove(overlaySlot(index))}
        if (storedA !== null) {await MediaStore.save(overlaySlot(other), storedA)} else {await MediaStore.remove(overlaySlot(other))}
    }

    /** A line or a few of text as a layer, in the first free slot */
    async addText(spec: TextSpec): Promise<number> {
        if (this.freeOverlay < 0) {
            this.showMessage(`All ${OverlayCount} layers are in use, remove one first.`)
            return -1
        }
        // drawn before the layer takes its slot, so an undo meanwhile cannot leave half a layer
        const blob = await renderText(spec)
        const index = this.freeOverlay
        if (index < 0) {return -1}
        this.#overlays[index].state = {...this.#overlays[index].state, text: {...spec}, shape: null, placement: "screen"}
        await this.#loadOverlay(index, blob, Studio.#textName(spec), true)
        this.history.touch()
        this.#saveSettings()
        return index
    }

    /** A ring, arrow, underline or box as a layer, in the first free slot; it draws itself on with Reveal */
    async addShape(spec: ShapeSpec): Promise<number> {
        if (this.freeOverlay < 0) {
            this.showMessage(`All ${OverlayCount} layers are in use, remove one first.`)
            return -1
        }
        // drawn before the layer takes its slot, so an undo meanwhile cannot leave half a layer
        const blob = await renderShape(spec)
        const index = this.freeOverlay
        if (index < 0) {return -1}
        this.#overlays[index].state = {...this.#overlays[index].state, text: null, shape: {...spec}, placement: "surface", reveal: "draw"}
        await this.#loadOverlay(index, blob, Studio.#shapeName(spec), true)
        this.history.touch()
        this.#saveSettings()
        return index
    }

    /** Draws the shape again after an edit; where it sits and its keys stay */
    async updateShape(index: number, change: Partial<ShapeSpec>): Promise<void> {
        const slot = this.#overlays[index]
        if (slot.state.shape === null) {return}
        const spec = {...slot.state.shape, ...change}
        slot.state = {...slot.state, shape: spec}
        this.#textCanvases[index].progress = Number.NaN
        await this.#loadOverlay(index, await renderShape(spec), Studio.#shapeName(spec), true, true)
        this.history.touch()
        this.#saveSettings()
    }

    static #shapeName(spec: ShapeSpec): string {return ShapeKinds.find(([kind]) => kind === spec.kind)?.[1] ?? "Shape"}

    /** A picture from the brand kit or a workflow as a layer; returns its slot, or -1 when all are in use */
    async addOverlayBlob(blob: Blob, name: string): Promise<number> {
        const index = this.freeOverlay
        if (index < 0) {return -1}
        const before = this.#overlays[index].state
        this.#overlays[index].state = {...before, text: null, shape: null, reveal: isDrawnReveal(before.reveal) ? "left" : before.reveal}
        await this.#loadOverlay(index, blob, name, true)
        return index
    }

    /**
     * An overlay of your own, such as a light leak, dust, film burn or grain video: a layer over the whole frame,
     * flat on the screen, blended with Screen so its black parts disappear. It stays a layer you can edit in Layers.
     */
    async addEffectOverlay(file: File): Promise<number> {
        if (this.freeOverlay < 0) {
            this.showMessage(`All ${OverlayCount} layers are in use, remove one in Layers first.`)
            return -1
        }
        this.history.commit()
        const index = await this.addOverlayBlob(file, file.name)
        const media = index < 0 ? null : this.#overlays[index].media
        if (index < 0 || media === null) {return -1}
        // as wide as the frame, or taller when the file is taller than the frame, so it always covers it
        const frame = this.renderer === null ? 16 / 9 : this.renderer.width / Math.max(1, this.renderer.height)
        const aspect = media.width / Math.max(1, media.height)
        this.#overlays[index].state = {...this.#overlays[index].state, placement: "screen", blend: "screen", reveal: "left"}
        this.params.update({
            [overlayKey(index, "x")]: 0.5, [overlayKey(index, "y")]: 0.5, [overlayKey(index, "s")]: Math.max(1, frame / aspect),
            [overlayKey(index, "r")]: 0, [overlayKey(index, "a")]: 1, [overlayKey(index, "w")]: 1, [overlayKey(index, "b")]: 0
        })
        this.#saveSettings()
        this.#layers.notify(this)
        this.renderer?.restart()
        this.history.commit()
        this.showMessage(`${file.name} added as an overlay on layer ${index + 1}. Set its blend, opacity and timing in Layers.`)
        return index
    }

    /** The picture from a file, for workflows that need it before they build the shot */
    async loadPicture(file: File): Promise<void> {await this.loadFile("plugin", file)}

    /** Draws the text again after an edit; where it sits and its keys stay */
    async updateText(index: number, change: Partial<TextSpec>): Promise<void> {
        const slot = this.#overlays[index]
        if (slot.state.text === null) {return}
        const spec = {...slot.state.text, ...change}
        slot.state = {...slot.state, text: spec}
        await this.#loadOverlay(index, await renderText(spec), Studio.#textName(spec), true, true)
        this.history.touch()
        this.#saveSettings()
    }

    static #textName(spec: TextSpec): string {
        const first = spec.content.split("\n")[0].trim()
        return `“${first.length > 28 ? first.slice(0, 27) + "…" : first}”`
    }

    /**
     * One-click layer animations, keyed from the playhead: in-moves over the next 0.6 s,
     * the out-move over the last 0.6 s of the play range. Opacity, size and position stay animatable afterwards.
     */
    /** Adds a ready-made animated title at the playhead, as one undo step. Edit its words and look in Layers afterwards. */
    async addTitle(preset: TitlePreset): Promise<void> {
        const look = TitleLooks[preset]
        // held from the start, so adding the layer, placing it and animating it is a single undo step
        this.history.hold(true)
        let index = -1
        try {
            index = await this.addText({...DefaultText, ...look.spec})
            if (index < 0) {return}
            this.setOverlayState(index, {reveal: look.reveal})
            this.params.update({[overlayKey(index, "x")]: look.spec.align === "left" ? 0.3 : 0.5, [overlayKey(index, "y")]: look.y, [overlayKey(index, "s")]: look.size})
            this.animateLayer(index, look.move)
        } finally {this.history.hold(false)}
        if (index < 0) {return}
        this.showMessage(`${TitlePresets.find(([id]) => id === preset)?.[1]} added on layer ${index + 1}. Change the words in Layers.`)
    }

    animateLayer(index: number, move: LayerMove): void {
        const {animation, params} = this
        const values = params.values
        const key = (param: "x" | "y" | "s" | "r" | "a" | "w") => overlayKey(index, param)
        const length = 0.6
        const into = move !== "fadeOut" && move !== "wipeOut"
        const from = into ? animation.snap(animation.time) : animation.snap(Math.max(animation.start, animation.end - length))
        const to = into ? animation.snap(Math.min(animation.end, from + length)) : animation.end
        this.history.commit()
        const opacity = Math.max(0.05, values[key("a")])
        const moves: Array<readonly [NumberKey, number, number]> = []
        switch (move) {
            case "fadeIn": moves.push([key("a"), 0, opacity]); break
            case "slideUp": moves.push([key("y"), values[key("y")] + 0.08, values[key("y")]], [key("a"), 0, opacity]); break
            case "slideDown": moves.push([key("y"), values[key("y")] - 0.08, values[key("y")]], [key("a"), 0, opacity]); break
            case "slideLeft": moves.push([key("x"), values[key("x")] + 0.1, values[key("x")]], [key("a"), 0, opacity]); break
            case "slideRight": moves.push([key("x"), values[key("x")] - 0.1, values[key("x")]], [key("a"), 0, opacity]); break
            case "pop": moves.push([key("s"), values[key("s")] * 0.6, values[key("s")]], [key("a"), 0, opacity]); break
            case "spin": moves.push([key("r"), values[key("r")] - 90, values[key("r")]], [key("a"), 0, opacity]); break
            case "wipe": moves.push([key("w"), 0, 1]); break
            case "fadeOut": moves.push([key("a"), opacity, 0]); break
            case "wipeOut": moves.push([key("w"), 1, 0]); break
        }
        animation.setKeys(moves.map(([channel, start]) => [channel, start] as const), from)
        animation.setKeys(moves.map(([channel, , end]) => [channel, end] as const), to)
        const ids = new Set(moves.map(([channel]) => animation.keyAt(channel, from)?.id ?? -1))
        animation.applyPreset(ids, move === "pop" ? "back" : move === "wipe" || move === "wipeOut" ? "easeInOut" : into ? "easeOut" : "easeIn")
        this.history.commit()
        this.showMessage(`${LayerMoves.find(([kind]) => kind === move)?.[1]} keyed from ${from.toFixed(2)} s to ${to.toFixed(2)} s.`)
    }

    setOverlayState(index: number, state: Partial<OverlayState>): void {
        const slot = this.#overlays[index]
        slot.state = sanitizeOverlay({...slot.state, ...state, timing: {...slot.state.timing, ...state.timing}})
        if (slot.media !== null) {slot.media.timing = slot.state.timing}
        // a new reveal mode draws the layer afresh, whole or typed on
        slot.media?.invalidate()
        this.#textCanvases[index].progress = Number.NaN
        this.renderer?.restart()
        this.history.touch()
        this.#saveSettings()
        this.#layers.notify(this)
    }

    /** Moves the selected layer with the pointer, in the units of its placement. */
    moveOverlay(index: number, dx: number, dy: number): void {
        const values = this.params.values
        this.params.update({[overlayKey(index, "x")]: values[overlayKey(index, "x")] + dx, [overlayKey(index, "y")]: values[overlayKey(index, "y")] + dy})
    }

    scaleOverlay(index: number, factor: number): void {
        const key = overlayKey(index, "s")
        this.params.update({[key]: Math.min(2, Math.max(0.01, this.params.values[key] * factor))})
    }

    // --- layer timing

    timing(slot: Slot): Readonly<LayerTiming> {return this.#timing[slot]}

    setTiming(slot: Slot, timing: Partial<LayerTiming>): void {
        this.#timing[slot] = sanitizeTiming({...this.#timing[slot], ...timing})
        const media = this.#media[slot]
        if (media !== null) {media.timing = this.#timing[slot]}
        this.renderer?.restart()
        this.history.touch()
        this.#saveSettings()
        this.#layers.notify(this)
    }

    get isBusy(): boolean {return this.#isBusy}
    get isExporting(): boolean {return this.#isExporting}
    /** Aspect ratio of the picture, zero fills the window */
    get ratio(): number {return this.#ratio}
    set ratio(value: number) {
        const changed = Math.abs(value - this.#ratio) > 1e-4
        this.#ratio = value
        this.#layout.notify(value)
        // a workflow video you have not changed yet is laid out again for the new frame
        if (changed && value > 0 && this.canRebuild) {void this.rebuildFor(value)}
    }

    #workflow: Nullable<{ run: (ratio: number) => Promise<void>, stamp: string }> = null
    #rebuilding = false
    #workflowStamp(): string {return JSON.stringify(this.animation.toJSON()) + JSON.stringify(this.params.values)}
    /** Called by a workflow once it has built the video: how to build it again for another frame */
    setWorkflow(run: (ratio: number) => Promise<void>): void {this.#workflow = {run, stamp: this.#workflowStamp()}}
    get canRebuild(): boolean {return !this.#rebuilding && this.#workflow !== null && this.#workflow.stamp === this.#workflowStamp()}
    async rebuildFor(ratio: number): Promise<boolean> {
        const workflow = this.#workflow
        if (workflow === null || this.#rebuilding) {return false}
        this.#rebuilding = true
        try {
            await workflow.run(ratio)
        } finally {
            this.#rebuilding = false
        }
        return true
    }

    media(slot: Slot): Nullable<Media> {return this.#media[slot]}

    subscribeMessage(observer: Observer<string>): Subscription {return this.#message.subscribe(observer)}
    /** After a capture or recording: time to cut the picture down to the plugin */
    subscribeCropRequest(observer: Observer<Slot>): Subscription {return this.#cropRequest.subscribe(observer)}

    crop(slot: Slot): Crop {return this.#timing[slot].crop}
    setCrop(slot: Slot, crop: Crop): void {
        this.setTiming(slot, {crop})
        const media = this.#media[slot]
        if (slot === "plugin" && media !== null) {this.#fitFront(media.aspect)}
    }
    subscribeBusy(observer: Observer<boolean>): Subscription {return this.#busy.subscribe(observer)}
    subscribeLayout(observer: Observer<number>): Subscription {return this.#layout.subscribe(observer)}
    subscribeLayers(observer: Observer<this>): Subscription {return this.#layers.subscribe(observer)}

    showMessage(message: string): void {this.#message.notify(message)}

    renderFrame(): void {
        const renderer = this.renderer
        if (renderer === null || this.#isBusy) {return}
        this.#tick(renderer)
        // more passes per display frame while the graphics card keeps up, fewer when frames start to drop
        const now = performance.now()
        const interval = now - this.#lastFrame
        this.#lastFrame = now
        if (interval < 20) {
            this.#passesPerFrame = Math.min(6, this.#passesPerFrame + 0.25)
        } else if (interval > 28) {
            this.#passesPerFrame = Math.max(1, this.#passesPerFrame / 2)
        }
        for (let pass = 0; pass < Math.floor(this.#passesPerFrame); pass++) {
            if (!renderer.hasImage || renderer.isComplete) {return}
            renderer.time = this.animation.time
            renderer.render(this.#finalAt(this.params.values, this.animation.time))
        }
    }

    // --- layers

    async loadUrl(slot: Slot, url: string, name: string): Promise<void> {
        await this.#load(slot, () => Media.fromUrl(url, name))
    }

    async loadFile(slot: Slot, file: File | undefined): Promise<void> {
        if (file === undefined || this.#isBusy) {return}
        if (!file.type.startsWith("image/") && !file.type.startsWith("video/") && !/\.(mp4|m4v|mov|webm)$/i.test(file.name)) {
            this.showMessage("Use an image (PNG, JPG, WebP, GIF) or a video (MP4, WebM).")
            return
        }
        await this.#load(slot, () => Media.fromBlob(file, file.name), {blob: file, name: file.name})
        // a video with sound brings its sound along, unless music is already there
        const media = this.#media[slot]
        if (slot === "plugin" && media !== null && media.isAnimated && file.type.startsWith("video/")) {
            if (this.#audio === null) {
                if (await this.#loadVideoSound(file)) {this.showMessage(`The sound of ${file.name} is the music track now. Switch off “Video sound” in the Picture panel to mute it.`)}
            } else {
                this.showMessage("Your music stays. To use the video's own sound, switch on “Video sound” in the Picture panel.")
            }
        }
    }

    /** A file dropped on the page: music goes to the audio, a project file opens, pictures and videos become the picture. */
    async dropFile(file: File | undefined, behind: boolean): Promise<void> {
        if (file === undefined || this.#isBusy) {return}
        if (file.type.startsWith("audio/") || /\.(mp3|wav|m4a|aac|ogg|oga|flac|opus)$/i.test(file.name)) {
            await this.loadAudio(file)
        } else if (file.type === "application/json" || /\.json$/i.test(file.name)) {
            await this.openProject(file)
        } else if (Fonts.isFile(file)) {
            try {
                const family = await Fonts.add(file)
                this.showMessage(`${family} loaded. Pick it in a text layer's font menu.`)
            } catch (_) {
                this.showMessage("That file could not be loaded as a font. Use TTF, OTF, WOFF or WOFF2.")
            }
        } else {
            await this.loadFile(behind ? "background" : "plugin", file)
        }
    }

    removeBackground(): void {
        this.#media.background?.dispose()
        this.#media.background = null
        this.#fileIds.background = null
        MediaStore.remove("background")
        this.renderer?.clearBackground()
        this.history.touch()
        this.#layers.notify(this)
    }

    async captureScreen(): Promise<void> {
        if (this.renderer === null || this.#isBusy) {return}
        this.#setBusy(true)
        this.showMessage("Choose a window to capture")
        let blob: Nullable<Blob> = null
        try {
            blob = await Capture.still()
            this.showMessage("")
        } catch (reason) {
            console.warn(reason)
            this.showMessage("The capture failed. Check that your browser may record the screen in the system settings.")
        } finally {
            this.#setBusy(false)
            this.#layout.notify(this.#ratio)
        }
        const captured = blob
        if (captured !== null) {
            await this.#load("plugin", () => Media.fromBlob(captured, "Capture.png"), {blob: captured, name: "Capture.png"})
            this.#cropRequest.notify("plugin")
        }
    }

    get isRecording(): boolean {return this.#recording !== null}
    get recordingSeconds(): number {return this.#recording === null ? 0 : (performance.now() - this.#recording.started) / 1000}

    /** Records an app window as the moving picture: tweak the plugin while it records, then stop. */
    async toggleRecording(): Promise<void> {
        const running = this.#recording
        if (running !== null) {
            await running.stop()
            return
        }
        if (this.renderer === null || this.#isBusy) {return}
        try {
            const recording = await Capture.record()
            if (recording === null) {return}
            this.#recording = recording
            this.#state.notify(this)
            this.showMessage("Recording. Use your plugin now, then press Stop recording.")
            const blob = await recording.stopped
            this.#recording = null
            this.#state.notify(this)
            if (blob === null) {
                this.showMessage("Nothing was recorded.")
                return
            }
            const name = blob.type.includes("mp4") ? "Recording.mp4" : "Recording.webm"
            await this.#load("plugin", () => Media.fromBlob(blob, name), {blob, name})
            // the sound of the recording becomes the music track, in sync with the picture
            if (recording.hasAudio) {
                await this.loadAudio(new File([blob], name.replace("Recording", "Recording sound"), {type: blob.type}))
            } else {
                this.showMessage("Recorded without sound. To record your DAW's sound, share your entire screen and tick “Share system audio”.")
            }
            this.#cropRequest.notify("plugin")
        } catch (reason) {
            console.warn(reason)
            this.#recording = null
            this.#state.notify(this)
            this.showMessage("The recording failed. Check that your browser may record the screen in the system settings.")
        }
    }

    /** Brings back the pictures and music of the last visit, or the example picture. */
    async restoreSession(): Promise<void> {
        await Fonts.restore()
        const [plugin, background, audio] = await Promise.all(
            [MediaStore.load("plugin"), MediaStore.load("background"), MediaStore.load("audio")])
        if (plugin !== null) {
            await this.#load("plugin", () => Media.fromBlob(plugin.blob, plugin.name))
            if (this.#media.plugin !== null) {this.#fileIds.plugin = this.#addFile(plugin)}
        }
        if (background !== null) {
            await this.#load("background", () => Media.fromBlob(background.blob, background.name))
            if (this.#media.background !== null) {this.#fileIds.background = this.#addFile(background)}
        }
        for (let index = 0; index < OverlayCount; index++) {
            const stored = await MediaStore.load(overlaySlot(index))
            if (stored === null) {continue}
            await this.#loadOverlay(index, stored.blob, stored.name, false)
            const slot = this.#overlays[index]
            if (slot.media !== null && slot.state.text === null && slot.state.shape === null) {slot.file = this.#addFile(stored)}
        }
        if (audio !== null) {
            try {
                this.#audio = await AudioTrack.fromBlob(audio.blob, audio.name, this.#context())
                this.#fileIds.audio = this.#addFile(audio)
                this.#layers.notify(this)
                this.#state.notify(this)
            } catch (_) {/* the stored file is unreadable, it stays forgotten */}
        }
        // the files of the last visit are where undo starts, not a step of their own
        this.history.rebase()
    }

    #addFile(file: StoredFile): string {
        const id = `file${++this.#fileCount}`
        this.#files.set(id, file)
        return id
    }

    /** Forgets the files no undo or redo step can bring back */
    #keepFiles(steps: ReadonlyArray<string>): void {
        const inUse = new Set([this.#fileIds.plugin, this.#fileIds.background, this.#fileIds.audio, ...this.#overlays.map(({file}) => file)])
        for (const id of [...this.#files.keys()]) {
            if (!inUse.has(id) && !steps.some(step => step.includes(`"${id}"`))) {this.#files.delete(id)}
        }
    }

    /** After undo or redo: each picture, video and the music go back to the slot their settings belong to */
    #restoreFiles(files: unknown): void {
        const ids = (typeof files === "object" && files !== null ? files : {}) as Record<string, unknown>
        const known = (id: unknown): Nullable<string> => typeof id === "string" && this.#files.has(id) ? id : null
        for (const slot of ["plugin", "background"] as const) {
            const id = known(ids[slot])
            if (id === this.#fileIds[slot]) {continue}
            this.#fileIds[slot] = id
            if (id === null) {
                this.#media[slot]?.dispose()
                this.#media[slot] = null
                if (slot === "plugin") {this.renderer?.clearImage()} else {this.renderer?.clearBackground()}
                void MediaStore.remove(slot)
            } else {
                const stored = this.#files.get(id)!
                void MediaStore.save(slot, stored)
                void this.#load(slot, () => Media.fromBlob(stored.blob, stored.name))
            }
        }
        const audio = known(ids.audio)
        if (audio !== this.#fileIds.audio) {
            this.#fileIds.audio = audio
            this.#stopAudio()
            this.#audio = null
            if (audio === null) {
                void MediaStore.remove("audio")
            } else {
                const stored = this.#files.get(audio)!
                void MediaStore.save("audio", stored)
                void AudioTrack.fromBlob(stored.blob, stored.name, this.#context()).then(track => {
                    if (this.#fileIds.audio !== audio) {return}
                    this.#audio = track
                    if (this.playing) {this.#startAudio()}
                    this.#layers.notify(this)
                    this.#state.notify(this)
                }, reason => console.warn(reason))
            }
        }
        // layers: a picture that only moved to another slot is handed over, one that was removed is loaded again
        const wanted = Array.isArray(ids.overlays) ? ids.overlays.map(known) : []
        const pool = new Map<string, Media>()
        const changed = this.#overlays.flatMap((slot, index) => (wanted[index] ?? null) === slot.file ? [] : [index])
        for (const index of changed) {
            const slot = this.#overlays[index]
            if (slot.media !== null) {
                if (slot.file !== null) {pool.set(slot.file, slot.media)} else {slot.media.dispose()}
            }
            slot.media = null
            slot.file = wanted[index] ?? null
            this.renderer?.clearOverlay(index)
        }
        for (const index of changed) {
            const slot = this.#overlays[index]
            const id = slot.file
            if (id === null) {
                if (slot.state.text === null && slot.state.shape === null) {
                    void MediaStore.remove(overlaySlot(index))
                    if (this.#selectedOverlay === index) {this.#selectedOverlay = -1}
                }
                continue
            }
            const stored = this.#files.get(id)!
            void MediaStore.save(overlaySlot(index), stored)
            const media = pool.get(id)
            if (media !== undefined) {
                pool.delete(id)
                slot.media = media
                media.timing = slot.state.timing
                media.invalidate()
                continue
            }
            void Media.fromBlob(stored.blob, stored.name).then(media => {
                if (this.#overlays[index] !== slot || slot.file !== id || slot.media !== null) {
                    media.dispose()
                    return
                }
                slot.media = media
                media.timing = slot.state.timing
                this.#layers.notify(this)
                this.renderer?.restart()
            }, reason => console.warn(reason))
        }
        pool.forEach(media => media.dispose())
    }

    async #load(slot: Slot, create: () => Promise<Media>, store?: StoredFile): Promise<void> {
        if (this.renderer === null) {return}
        try {
            this.showMessage("Loading")
            const media = await create()
            this.#media[slot]?.dispose()
            this.#media[slot] = media
            // a new file starts whole: the crop of the last one does not fit it
            if (store !== undefined) {this.#timing[slot] = {...this.#timing[slot], crop: FullCrop}}
            media.timing = this.#timing[slot]
            if (store !== undefined) {
                MediaStore.save(slot, store)
                this.#fileIds[slot] = this.#addFile(store)
                this.history.touch()
            }
            this.showMessage(media.shortened
                ? `${media.name} is too long to keep every frame in memory, it plays the first ${media.duration.toFixed(1)} s.` : "")
            // a new picture on an untouched straight-on camera shows whole, edge to edge, exactly as it is
            if (slot === "plugin" && store !== undefined) {this.#fitFront(media.aspect)}
            if (slot === "background" && this.params.values.fill && store !== undefined) {
                this.params.update({fill: false})
                this.showMessage("“Always fill the frame” is off now, so the background shows around the picture.")
            }
            // a new video on an empty timeline sets its length: the clip is the timeline
            if (slot === "plugin" && media.isAnimated && this.animation.isEmpty && store !== undefined) {
                this.animation.duration = Math.max(0.5, Math.round(media.duration * this.animation.fps) / this.animation.fps)
                this.animation.setRange(0, this.animation.duration)
            } else if (media.isAnimated && this.animation.isEmpty && media.duration > this.animation.duration) {
                this.animation.duration = Math.ceil(media.duration * 10) / 10
            }
            this.#layers.notify(this)
        } catch (reason) {
            console.warn(reason)
            this.showMessage(reason instanceof Error && reason.message.includes("format")
                ? reason.message : "That file could not be loaded.")
        }
    }

    #fitFront(imageAspect: number): void {
        const {yaw, pitch, roll} = this.params.values
        const animated = (["yaw", "pitch", "roll", "zoom", "x", "y"] as const).some(key => this.animation.isAnimated(key))
        if (animated || yaw !== 0 || pitch !== 0 || roll !== 0 || this.renderer === null) {return}
        const viewAspect = this.renderer.width / this.renderer.height
        this.params.update({x: 0.5, y: 0.5, fx: 0.5, fy: 0.5, zoom: Math.max(0.08, Math.min(1, viewAspect / imageAspect))})
    }

    #tick(renderer: Renderer): void {
        const {animation} = this
        const now = performance.now()
        if (this.playing) {
            const {start, end} = animation
            let next = animation.time + Math.min(0.1, (now - this.#lastTick) / 1000) * this.#speed
            if (next > end || next < start) {
                if (this.#loop && end - start > 1e-6) {
                    const length = end - start
                    next = start + ((next - start) % length + length) % length
                    animation.time = next
                    this.#startAudio()
                } else {
                    next = clamp(next, start, end)
                    this.setSpeed(0)
                }
            }
            animation.time = next
            // the handheld shake moves with time even when nothing is keyed
            if (this.params.values.shake > 0 || this.hasModulation) {renderer.restart()}
        }
        this.#lastTick = now
        for (const slot of ["plugin", "background"] as const) {
            const media = this.#media[slot]
            if (media === null) {continue}
            const source = media.frame(animation.time, this.#speed === 1)
            if (source !== null) {this.#setSource(renderer, slot, source, media.width, media.height)}
        }
        this.#overlays.forEach(({media, state}, index) => {
            renderer.setOverlayState(index, state.placement, state.visible, state.reveal, state.blend)
            if (media === null) {return}
            const source = media.frame(animation.time, this.#speed === 1)
            if (source !== null) {
                renderer.setOverlay(index, source, media.width, media.height)
                this.#textCanvases[index].progress = Number.NaN
            }
            this.#typeText(renderer, index, this.params.values)
        })
    }

    /** Shows the animated numbers at a time. */
    #apply(time: number, keep: ReadonlySet<NumberKey> = new Set()): void {
        const {animation, params} = this
        if (animation.isEmpty) {return}
        const update: Partial<Values> = {}
        let changed = false
        const scene = this.sceneTime(time)
        for (const channel of animation.animatedKeys) {
            if (keep.has(channel)) {continue}
            const value = animation.valueAt(channel, channel === "tspeed" || channel === "vol" ? time : scene)
            if (value !== null && Math.abs(value - params.values[channel]) > 1e-9) {
                update[channel] = value
                changed = true
            }
        }
        if (!changed) {return}
        this.#applying = true
        try {
            params.update(update)
        } finally {
            this.#applying = false
        }
    }

    /** Changes made by hand: auto-key writes them as keys, and they become a step for undo. */
    #onParams(values: Readonly<Values>): void {
        const previous = this.#previous
        this.#previous = {...values}
        if (this.#applying) {return}
        const changed = NumberKeys.filter(key => Math.abs(values[key] - previous[key]) > 1e-9)
        changed.forEach(key => this.#handEdited.add(key))
        if (this.#autoKey && changed.length > 0) {
            this.#setKeysAtPlayhead(changed.map(key => [key, values[key]] as const))
        }
        this.history.touch()
        this.#state.notify(this)
    }

    /** redraw: text and shape layers whose words or shape changed are drawn again, for undo and redo */
    #restore(snapshot: { values: unknown, animation: unknown, timing?: unknown, audio?: unknown, overlays?: unknown, markers?: unknown, files?: unknown },
             redraw: boolean = false): void {
        const before = this.#overlays.map(({state}) => state)
        this.#handEdited.clear()
        this.#applying = true
        try {
            const timing = (snapshot.timing ?? {}) as Record<string, unknown>
            for (const slot of ["plugin", "background"] as const) {
                this.#timing[slot] = sanitizeTiming(timing[slot])
                const media = this.#media[slot]
                if (media !== null) {media.timing = this.#timing[slot]}
            }
            this.#audioSettings = sanitizeAudio(snapshot.audio)
            this.#markers = Studio.#sanitizeMarkers(snapshot.markers)
            const overlays = Array.isArray(snapshot.overlays) ? snapshot.overlays : []
            this.#overlays.forEach((slot, index) => {
                slot.state = sanitizeOverlay(overlays[index])
                if (slot.media !== null) {slot.media.timing = slot.state.timing}
                this.#textCanvases[index].progress = Number.NaN
            })
            // a hand-edited or broken file must not put text or infinity into the look
            this.params.update(sanitize({...this.params.values, ...(typeof snapshot.values === "object" ? snapshot.values : {})}))
            this.animation.load(snapshot.animation)
        } finally {
            this.#applying = false
        }
        this.#apply(this.animation.time)
        if (redraw) {
            this.#restoreFiles(snapshot.files)
            this.#redrawLayers(before)
        }
        // the music follows a change of its placement, trim or volume while it plays
        if (this.playing) {this.#startAudio()}
        this.renderer?.restart()
        this.#saveSettings()
        this.#layers.notify(this)
    }

    /** After undo or redo: a text or shape layer shows its restored words or shape, or goes when it was not there */
    #redrawLayers(before: ReadonlyArray<OverlayState>): void {
        this.#overlays.forEach((slot, index) => {
            const {text, shape} = slot.state
            const old = before[index]
            if (JSON.stringify([text, shape]) === JSON.stringify([old.text, old.shape])) {return}
            // a quick second undo may restore another text before this one is drawn: only the latest is loaded
            if (text !== null) {
                void renderText(text).then(blob => slot.state.text === text ? this.#loadOverlay(index, blob, Studio.#textName(text), true, true) : undefined)
            } else if (shape !== null) {
                void renderShape(shape).then(blob => slot.state.shape === shape ? this.#loadOverlay(index, blob, Studio.#shapeName(shape), true, true) : undefined)
            } else if (slot.media !== null && slot.file === null && (old.text !== null || old.shape !== null)) {
                slot.media.dispose()
                slot.media = null
                this.renderer?.clearOverlay(index)
                void MediaStore.remove(overlaySlot(index))
                if (this.#selectedOverlay === index) {this.#selectedOverlay = -1}
            }
        })
    }

    // --- looks and projects

    /** The project as a file; your own fonts used by text layers travel inside it */
    async projectFile(): Promise<Blob> {
        const families = new Set(this.#overlays.flatMap(({media, state}) => media !== null && state.text !== null ? [state.text.font] : []))
        const fonts: Array<{ family: string, name: string, data: string }> = []
        for (const family of families) {
            const stored = await Fonts.file(family)
            if (stored === null) {continue}
            const data = await new Promise<string>((resolve, reject) => {
                const reader = new FileReader()
                reader.onload = () => resolve(String(reader.result))
                reader.onerror = () => reject(reader.error)
                reader.readAsDataURL(stored.blob)
            })
            fonts.push({family, name: stored.name, data})
        }
        return new Blob([JSON.stringify({
            fonts,
            type: ProjectType, version: 3, name: this.#projectName, values: this.params.values, animation: this.animation.toJSON(),
            timing: this.#timing, audio: this.#audioSettings, overlays: this.#overlays.map(({state}) => state), markers: this.#markers,
            modulators: this.#modulators, device: this.#device
        }, null, 2)], {type: "application/json"})
    }

    async openProject(file: File | undefined): Promise<void> {
        if (file === undefined || this.#isBusy) {return}
        try {
            const data = JSON.parse(await file.text())
            if (data?.type !== ProjectType) {throw new Error("not a project")}
            this.setSpeed(0)
            // an edit still settling is its own step, undo after opening goes back to it
            this.history.commit()
            const before = this.#overlays.map(({state}) => state)
            this.#restore({values: data.values, animation: data.animation ?? data.timeline, timing: data.timing, audio: data.audio,
                overlays: data.overlays, markers: data.markers})
            // a file without a name or device does not keep those of the project open before
            this.projectName = typeof data.name === "string" ? data.name : ""
            this.#modulators = sanitizeModulators(data.modulators)
            this.device = data.device
            // fonts that came inside the project
            if (Array.isArray(data.fonts)) {
                for (const font of data.fonts.slice(0, 10)) {
                    if (typeof font?.family !== "string" || typeof font?.data !== "string" || !font.data.startsWith("data:")) {continue}
                    try {
                        const blob = await (await fetch(font.data)).blob()
                        await Fonts.addNamed(font.family.slice(0, 60), blob, typeof font.name === "string" ? font.name : `${font.family}.ttf`)
                    } catch (reason) {console.warn(reason)}
                }
            }
            this.#saveSettings()
            this.history.commit()
            // text and shapes are in the file, so those layers are drawn again; pictures, videos and music are not
            for (let index = 0; index < OverlayCount; index++) {
                const slot = this.#overlays[index]
                if (slot.state.text !== null) {
                    await this.#loadOverlay(index, await renderText(slot.state.text), Studio.#textName(slot.state.text), true, true)
                } else if (slot.state.shape !== null) {
                    await this.#loadOverlay(index, await renderShape(slot.state.shape), Studio.#shapeName(slot.state.shape), true, true)
                } else if (slot.media !== null && (before[index].text !== null || before[index].shape !== null)) {
                    // the words or shape of the project open before do not stay on a layer the file does not draw
                    slot.media.dispose()
                    slot.media = null
                    slot.file = null
                    this.renderer?.clearOverlay(index)
                    void MediaStore.remove(overlaySlot(index))
                    if (this.#selectedOverlay === index) {this.#selectedOverlay = -1}
                }
            }
            this.#layers.notify(this)
            this.showMessage("Project opened, with its text, shapes and fonts. Pictures, videos and audio are not part of it, add them again if needed.")
        } catch (reason) {
            console.warn(reason)
            this.showMessage("That is not a Shotmesh project file.")
        }
    }

    // --- output

    async savePng(longSide: int, ratio: number = 0): Promise<void> {
        const renderer = this.renderer
        if (renderer === null || !renderer.hasImage || this.#isBusy) {return}
        this.setSpeed(0)
        this.#setBusy(true)
        try {
            this.#resizeForOutput(renderer, longSide, false, ratio)
            renderer.restart()
            let blob: Nullable<Blob> = null
            for (let pass = 1; pass <= Renderer.Passes; pass++) {
                renderer.time = this.animation.time
                renderer.render(this.#finalAt(this.params.values, this.animation.time))
                if (pass === Renderer.Passes) {
                    // must be requested in the same task as the draw call, the drawing buffer is not preserved
                    blob = await new Promise<Nullable<Blob>>(resolve => this.canvas.toBlob(resolve, "image/png"))
                } else if (pass % 4 === 0) {
                    this.showMessage(`Rendering ${Math.round(pass / Renderer.Passes * 100)}%`)
                    await new Promise(resolve => setTimeout(resolve))
                }
            }
            if (blob === null) {throw new Error("The canvas is too large")}
            Studio.download(blob, `${this.fileStem}-${Studio.#stamp()}.png`)
            this.showMessage("")
        } catch (reason) {
            console.warn(reason)
            this.showMessage("The PNG was not saved.")
        } finally {
            this.#setBusy(false)
            this.#layout.notify(this.#ratio)
        }
    }

    cancelExport(): void {this.#cancelled = true}

    /**
     * Renders the play range frame by frame: an MP4, MOV or WebM video, an animated GIF, or numbered PNGs in one zip.
     * The lens passes of a frame spread over the shutter time, which blurs what moves, like a film camera.
     */
    async exportVideo(longSide: int, format: VideoFormat, passes: int, shutter: number = 0, bitrate: number = 0, ratio: number = 0,
                      options: Readonly<{ loudness?: boolean, suffix?: string }> = {}): Promise<boolean> {
        const renderer = this.renderer
        if (renderer === null || !renderer.hasImage || this.#isBusy) {return false}
        if (this.#recording !== null) {
            this.showMessage("Stop the recording first, then export.")
            return false
        }
        // the zip file must be asked for first, while the click still counts as a user gesture
        let archive: Nullable<FrameArchive> = null
        if (format === "png") {
            archive = await FrameArchive.create(`${this.fileStem}-${Studio.#stamp()}-frames.zip`)
            if (archive === null) {return false}
        }
        const {animation} = this
        this.setSpeed(0)
        const restoreTime = animation.time
        this.#cancelled = false
        this.#isExporting = true
        this.#setBusy(true)
        const started = performance.now()
        let encoder: Nullable<VideoEncoder> = null
        let writer: Nullable<MediaWriter> = null
        let gif: Nullable<GifWriter> = null
        try {
            const side = format === "gif" ? Math.min(longSide, GifLongSide) : longSide
            const [width, height] = this.#resizeForOutput(renderer, side, format !== "gif" && format !== "png", ratio)
            const {fps, frameCount, start} = animation
            let failure: Nullable<Error> = null
            // the music of exactly the rendered frames, a GIF has no sound
            const track = this.#audioSettings.muted || format === "gif" ? null : this.#audio
            const sound = track === null ? null
                : await track.render(this.#audioSettings, start, start + frameCount / fps, 48000, time => this.audioLevel(time))
            // as loud as social apps play it: -14 LUFS, peaks kept below -1 dB
            let loudnessNote = ""
            if (sound !== null && options.loudness === true) {
                const change = normalizeLoudness(sound, -14, -1)
                loudnessNote = ` Music set to -14 LUFS (${change >= 0 ? "+" : ""}${change.toFixed(1)} dB).`
            }
            if (sound !== null && archive !== null) {await archive.add("shotmesh-audio.wav", toWav(sound))}
            let extension: string = format
            let note = side < longSide ? ` GIFs stop at ${GifLongSide} px, larger ones get huge.` : ""
            if (format === "gif") {
                gif = new GifWriter(width, height, fps)
            } else if (format !== "png") {
                // H.264 for MP4 and MOV opens everywhere, WebM with VP9 is the fallback that every Chromium browser can encode
                let config = format === "webm" ? null : await Studio.#encoderConfig(width, height, fps, bitrate)
                let container: Container = format === "mov" ? "mov" : "mp4"
                if (config === null) {
                    config = await Studio.#webmConfig(width, height, fps, bitrate)
                    if (format !== "webm" && config !== null) {
                        note += " This browser cannot encode H.264, so it is a WebM video (VP9). For Premiere or Final Cut use Chrome or Edge, or the PNG zip."
                    }
                    container = "webm"
                }
                if (config === null) {
                    this.showMessage("This browser cannot encode video at this size. Try a smaller size, Chrome or Edge, or the PNG zip.")
                    return false
                }
                const audioConfig: Nullable<AudioTrackConfig> = sound === null ? null
                    : container === "webm" ? await Studio.#opusConfig() : await Studio.#audioConfig()
                if (sound !== null && audioConfig === null) {
                    Studio.download(toWav(sound), "shotmesh-audio.wav")
                    note += " This browser cannot encode audio, the music is saved as a separate WAV file."
                }
                const target = writer = await MediaWriter.create(container, config.codec, fps, audioConfig)
                extension = container
                if (sound !== null && audioConfig !== null) {
                    this.showMessage("Encoding the audio")
                    await Studio.#encodeAudio(sound, target, audioConfig)
                }
                encoder = new VideoEncoder({
                    output: (chunk, metadata) => target.add(chunk, metadata),
                    error: error => failure = error
                })
                encoder.configure(config)
            }
            for (let index = 0; index < frameCount && !this.#cancelled; index++) {
                const time = start + index / fps
                const base = this.params.values
                const frameValues = this.keyedAt(base, time)
                for (const slot of ["plugin", "background"] as const) {
                    const media = this.#media[slot]
                    if (media !== null) {this.#setSource(renderer, slot, await media.frameAt(time), media.width, media.height)}
                }
                for (let layer = 0; layer < OverlayCount; layer++) {
                    const {media, state} = this.#overlays[layer]
                    renderer.setOverlayState(layer, state.placement, state.visible, state.reveal, state.blend)
                    if (media !== null && media.isAnimated) {renderer.setOverlay(layer, await media.frameAt(time), media.width, media.height)}
                    this.#typeText(renderer, layer, frameValues)
                }
                renderer.restart()
                let png: Nullable<Promise<Nullable<Blob>>> = null
                for (let pass = 1; pass <= passes; pass++) {
                    // centred on the frame, half of a 180° shutter before and after it
                    const offset = ((pass - 0.5) / passes - 0.5) * shutter / 360 / fps
                    renderer.time = time + offset
                    renderer.render(this.#finalAt(this.keyedAt(base, time + offset), time + offset), index + 1)
                    if (pass === passes) {
                        // captured in the same task as the draw call, the drawing buffer is not preserved
                        if (encoder !== null) {
                            const frame = new VideoFrame(this.canvas, {
                                timestamp: Math.round(index * 1e6 / fps), duration: Math.round(1e6 / fps)
                            })
                            encoder.encode(frame, {keyFrame: index % (fps * 2) === 0})
                            frame.close()
                        } else if (gif !== null) {
                            gif.capture(this.canvas)
                        } else {
                            png = new Promise<Nullable<Blob>>(resolve => this.canvas.toBlob(resolve, "image/png"))
                        }
                    } else if (pass % 6 === 0) {
                        await new Promise(resolve => setTimeout(resolve))
                    }
                }
                if (png !== null && archive !== null) {
                    const blob = await png
                    if (blob === null) {throw new Error("The canvas is too large")}
                    await archive.add(`shotmesh-${String(index).padStart(5, "0")}.png`, blob)
                }
                while (encoder !== null && encoder.encodeQueueSize > 2) {
                    await new Promise(resolve => setTimeout(resolve, 5))
                }
                if (failure !== null) {throw failure}
                if (writer !== null && writer.failure !== null) {throw writer.failure}
                const elapsed = (performance.now() - started) / 1000
                const left = Math.round(elapsed / (index + 1) * (frameCount - index - 1))
                this.showMessage(`Exporting frame ${index + 1} of ${frameCount} · about ${Studio.#clock(left)} left`)
                this.#progress.notify((index + 1) / frameCount)
            }
            if (this.#cancelled) {
                this.showMessage("Export cancelled.")
                await writer?.cancel()
                await archive?.cancel()
                return false
            }
            const fileName = `${this.fileStem}${options.suffix ?? ""}-${Studio.#stamp()}.${extension}`
            if (encoder !== null && writer !== null) {
                this.showMessage("Finishing the video")
                await encoder.flush()
                if (failure !== null) {throw failure}
                Studio.download(await writer.finish(), fileName)
            } else if (gif !== null) {
                this.showMessage("Finishing the GIF")
                Studio.download(gif.finish(), fileName)
            } else if (archive !== null) {
                this.showMessage("Finishing the zip")
                const blob = await archive.finish()
                if (blob !== null) {Studio.download(blob, archive.name)}
            }
            this.showMessage(`Exported ${frameCount} frames in ${Studio.#clock(Math.round((performance.now() - started) / 1000))}.${note}${loudnessNote}`)
            return true
        } catch (reason) {
            console.warn(reason)
            await writer?.cancel()
            await archive?.cancel()
            this.showMessage(`The export failed${reason instanceof Error ? `: ${reason.message}` : "."}`)
            return false
        } finally {
            if (encoder !== null && encoder.state !== "closed") {encoder.close()}
            this.#isExporting = false
            this.#progress.notify(0)
            this.#setBusy(false)
            for (const media of Object.values(this.#media)) {media?.invalidate()}
            this.#overlays.forEach(({media}) => media?.invalidate())
            animation.time = restoreTime
            this.#apply(restoreTime)
            this.#layout.notify(this.#ratio)
        }
    }

    /**
     * Renders the same project in several frames one after another, each file named after its frame.
     * Flat layers keep their size against the short side and stay inside the safe area, so text set for
     * a wide frame still fits a tall one.
     */
    async exportFormats(formats: ReadonlyArray<Readonly<{ ratio: number, longSide: int, suffix: string }>>, format: VideoFormat,
                        passes: int, shutter: number, bitrate: number, loudness: boolean): Promise<void> {
        // a workflow video not changed since it was built is built again for each frame: the best layout for each
        if (this.canRebuild) {
            const original = this.#ratio
            let built = 0
            for (let index = 0; index < formats.length; index++) {
                const entry = formats[index]
                this.showMessage(`Laying out ${entry.suffix.replace(/^-/, "")} (${index + 1} of ${formats.length})`)
                await this.rebuildFor(entry.ratio)
                const ok = await this.exportVideo(entry.longSide, format, passes, shutter, bitrate, entry.ratio, {loudness, suffix: entry.suffix})
                if (!ok) {break}
                built++
            }
            await this.rebuildFor(original > 0 ? original : 16 / 9)
            if (built === formats.length) {this.showMessage(`Rendered ${built} formats.`)}
            return
        }
        const values = {...this.params.values}
        const keys = this.animation.toJSON()
        const ratio = this.#ratio
        const from = ratio > 0 ? ratio : 16 / 9
        let done = 0
        try {
            for (let index = 0; index < formats.length; index++) {
                const entry = formats[index]
                this.#reframe(values, from, entry.ratio)
                this.showMessage(`Rendering ${entry.suffix.replace(/^-/, "")} (${index + 1} of ${formats.length})`)
                const ok = await this.exportVideo(entry.longSide, format, passes, shutter, bitrate, entry.ratio, {loudness, suffix: entry.suffix})
                this.params.update(values)
                this.animation.load(keys)
                if (!ok) {break}
                done++
            }
        } finally {
            this.params.update(values)
            this.animation.load(keys)
            this.ratio = ratio
        }
        if (done === formats.length) {this.showMessage(`Rendered ${done} formats.`)}
    }

    #reframe(values: Readonly<Values>, from: number, to: number): void {
        const factor = Math.max(from, 1) / Math.max(to, 1)
        const update: Partial<Values> = {}
        const changes = new Map<number, { value: number }>()
        this.#overlays.forEach(({media, state}, index) => {
            if (media === null || state.placement !== "screen") {return}
            const size = overlayKey(index, "s"), x = overlayKey(index, "x"), y = overlayKey(index, "y")
            const fit = (value: number) => Math.min(0.88, value * factor)
            const inside = (value: number) => Math.max(0.08, Math.min(0.92, value))
            update[size] = fit(values[size])
            update[x] = inside(values[x])
            update[y] = inside(values[y])
            for (const key of this.animation.keys(size)) {changes.set(key.id, {value: fit(key.value)})}
            for (const key of this.animation.keys(x)) {changes.set(key.id, {value: inside(key.value)})}
            for (const key of this.animation.keys(y)) {changes.set(key.id, {value: inside(key.value)})}
        })
        this.params.update(update)
        if (changes.size > 0) {this.animation.transform(changes)}
    }

    static download(blob: Blob, name: string): void {
        const url = URL.createObjectURL(blob)
        const anchor = document.createElement("a")
        anchor.href = url
        anchor.download = name
        anchor.click()
        setTimeout(() => URL.revokeObjectURL(url), 60_000)
    }

    /** Sizes the canvas for output with the current picture ratio, H.264 needs even sides. */
    /** A ratio above zero gives the exact frame asked for, zero keeps the picture's current one */
    #resizeForOutput(renderer: Renderer, longSide: int, even: boolean, exact: number = 0): [int, int] {
        const ratio = exact > 0 ? exact : renderer.width / renderer.height
        const round = (value: number) => even ? Math.max(2, Math.round(value / 2) * 2) : Math.round(value)
        const width = ratio >= 1 ? longSide : round(longSide * ratio)
        const height = ratio >= 1 ? round(longSide / ratio) : longSide
        renderer.resize(width, height)
        return [width, height]
    }

    /** bitrate in bits per second, zero picks one from the size */
    static async #encoderConfig(width: int, height: int, fps: int, chosen: number = 0): Promise<Nullable<VideoEncoderConfig>> {
        if (typeof VideoEncoder === "undefined") {return null}
        // about 0.15 bits per pixel, generous for grain and soft gradients
        const bitrate = chosen > 0 ? Math.round(chosen) : Math.round(Math.min(80e6, Math.max(8e6, width * height * fps * 0.15)))
        // High, Main and Baseline profile, from level 5.2 down, on the graphics card first and then in software
        const codecs = ["avc1.640034", "avc1.640033", "avc1.640032", "avc1.64002A", "avc1.640028",
            "avc1.4D0034", "avc1.4D0033", "avc1.4D002A", "avc1.42E034", "avc1.42E033", "avc1.42E02A", "avc1.42001F"]
        for (const hardwareAcceleration of ["no-preference", "prefer-hardware", "prefer-software"] as const) {
            for (const codec of codecs) {
                const config: VideoEncoderConfig = {
                    codec, width, height, bitrate, framerate: fps, avc: {format: "avc"}, latencyMode: "quality", hardwareAcceleration
                }
                try {
                    const {supported} = await VideoEncoder.isConfigSupported(config)
                    if (supported === true) {return config}
                } catch (_) {/* try the next one */}
            }
        }
        return null
    }

    static async #webmConfig(width: int, height: int, fps: int, chosen: number = 0): Promise<Nullable<VideoEncoderConfig>> {
        if (typeof VideoEncoder === "undefined") {return null}
        const bitrate = chosen > 0 ? Math.round(chosen) : Math.round(Math.min(80e6, Math.max(8e6, width * height * fps * 0.12)))
        for (const codec of ["vp09.00.51.08", "vp09.00.41.08", "vp09.00.31.08", "vp8"]) {
            const config: VideoEncoderConfig = {codec, width, height, bitrate, framerate: fps, latencyMode: "quality"}
            try {
                const {supported} = await VideoEncoder.isConfigSupported(config)
                if (supported === true) {return config}
            } catch (_) {/* try the next one */}
        }
        return null
    }

    static async #opusConfig(): Promise<Nullable<AudioTrackConfig>> {
        if (typeof AudioEncoder === "undefined") {return null}
        try {
            const {supported} = await AudioEncoder.isConfigSupported({codec: "opus", sampleRate: 48000, numberOfChannels: 2, bitrate: 160000})
            return supported === true ? {codec: "opus", sampleRate: 48000, channels: 2, bitrate: 160000} : null
        } catch (_) {
            return null
        }
    }

    /** The sound codec an MP4 or MOV gets in this browser: AAC where it can encode it, else Opus, else none */
    static async mp4AudioCodec(): Promise<Nullable<"aac" | "opus">> {return (await Studio.#audioConfig())?.codec ?? null}

    /** AAC where the browser can, which every editor and player reads, else Opus. */
    static async #audioConfig(): Promise<Nullable<AudioTrackConfig>> {
        if (typeof AudioEncoder === "undefined") {return null}
        for (const [codec, name, bitrate] of [["aac", "mp4a.40.2", 192000], ["opus", "opus", 160000]] as const) {
            try {
                const {supported} = await AudioEncoder.isConfigSupported({codec: name, sampleRate: 48000, numberOfChannels: 2, bitrate})
                if (supported === true) {return {codec, sampleRate: 48000, channels: 2, bitrate}}
            } catch (_) {/* try the next one */}
        }
        return null
    }

    static async #encodeAudio(sound: AudioBuffer, writer: MediaWriter, config: AudioTrackConfig): Promise<void> {
        let failure: Nullable<Error> = null
        const encoder = new AudioEncoder({output: (chunk, metadata) => writer.addAudio(chunk, metadata), error: error => failure = error})
        encoder.configure({
            codec: config.codec === "aac" ? "mp4a.40.2" : "opus",
            sampleRate: config.sampleRate, numberOfChannels: config.channels, bitrate: config.bitrate,
            ...(config.codec === "aac" ? {aac: {format: "aac"}} : {})
        } as AudioEncoderConfig)
        const channels = Array.from({length: config.channels}, (_, channel) =>
            sound.getChannelData(Math.min(channel, sound.numberOfChannels - 1)))
        const block = 4800
        for (let position = 0; position < sound.length; position += block) {
            const frames = Math.min(block, sound.length - position)
            const data = new Float32Array(frames * config.channels)
            channels.forEach((samples, channel) => data.set(samples.subarray(position, position + frames), channel * frames))
            const audioData = new AudioData({
                format: "f32-planar", sampleRate: config.sampleRate, numberOfFrames: frames,
                numberOfChannels: config.channels, timestamp: Math.round(position * 1e6 / config.sampleRate), data
            })
            encoder.encode(audioData)
            audioData.close()
        }
        await encoder.flush()
        encoder.close()
        if (failure !== null) {throw failure}
    }

    /** Date and time for file names, so exports never overwrite each other */
    static #stamp(): string {
        const now = new Date()
        const two = (value: number) => String(value).padStart(2, "0")
        return `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`
    }

    static #clock(seconds: number): string {
        return seconds >= 60 ? `${Math.floor(seconds / 60)} min ${seconds % 60} s` : `${seconds} s`
    }

    #setBusy(value: boolean): void {
        this.#isBusy = value
        this.#busy.notify(value)
    }
}
