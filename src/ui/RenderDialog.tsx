import {Lifecycle} from "@opendaw/lib-std"
import {createElement} from "@opendaw/lib-jsx"
import {FrameRates} from "@/animation"
import {Studio, VideoFormat} from "@/studio"
import {GifLongSide} from "@/gif"
import {Actions} from "@/ui/actions"
import {Icon} from "@/ui/icons"
import {PageFrame} from "@/ui/frame"
import {setOn} from "@/ui/state"

/** Where the clip is going, with the frame and size that place wants. The custom one takes any width and height. */
type Target = Readonly<{ id: string, name: string, detail: string, ratio: number, longSide: number }>

export const Targets: ReadonlyArray<Target> = [
    {id: "page", name: "As set on the page", detail: "The frame and scale from the viewport bar", ratio: -2, longSide: -2},
    {id: "reels", name: "Reels · TikTok · Shorts", detail: "9:16 · 1080 × 1920", ratio: 9 / 16, longSide: 1920},
    {id: "feed", name: "Instagram feed", detail: "4:5 · 1080 × 1350", ratio: 4 / 5, longSide: 1350},
    {id: "square", name: "Square post", detail: "1:1 · 2160 × 2160", ratio: 1, longSide: 2160},
    {id: "youtube", name: "YouTube 4K", detail: "16:9 · 3840 × 2160", ratio: 16 / 9, longSide: 3840},
    {id: "qhd", name: "2K", detail: "16:9 · 2560 × 1440", ratio: 16 / 9, longSide: 2560},
    {id: "hd", name: "Full HD", detail: "16:9 · 1920 × 1080", ratio: 16 / 9, longSide: 1920},
    {id: "product", name: "Product page", detail: "16:10 · 2880 × 1800", ratio: 16 / 10, longSide: 2880},
    {id: "banner", name: "Banner", detail: "21:9 · 2560 × 1097", ratio: 21 / 9, longSide: 2560},
    {id: "custom", name: "Custom size", detail: "Any width and height", ratio: -1, longSide: -1}
]
const Qualities: ReadonlyArray<readonly [string, number, string]> = [
    ["Draft", 8, "8 lens samples a frame, fast preview"], ["Good", 24, "24 samples, clean for social"], ["Best", 48, "48 samples, final delivery"]
]
const Shutters: ReadonlyArray<readonly [string, number]> = [["Off", 0], ["90°", 90], ["180°", 180], ["270°", 270], ["360°", 360]]
const Storage = "guimeshRender"

type Settings = {
    target: string, format: VideoFormat, passes: number, shutter: number,
    width: number, height: number, bitrate: number, every: boolean, loudness: boolean
}

/** "Every format": the three frames social video needs, from one project */
const EveryFormat: ReadonlyArray<Readonly<{ ratio: number, longSide: number, suffix: string }>> = [
    {ratio: 9 / 16, longSide: 1920, suffix: "-9x16"}, {ratio: 1, longSide: 1080, suffix: "-1x1"}, {ratio: 16 / 9, longSide: 1920, suffix: "-16x9"}
]

const even = (value: number) => Math.max(16, Math.min(7680, Math.round(value / 2) * 2))

/** The render dialog: destination or any custom size, format, frame rate, samples, shutter and bitrate, with live progress. */
export const RenderDialog = ({lifecycle, studio}: { lifecycle: Lifecycle, studio: Studio }) => {
    let settings: Settings = {target: "youtube", format: "mp4", passes: 24, shutter: 180, width: 1920, height: 1080, bitrate: 0, every: false, loudness: false}
    try {settings = {...settings, ...JSON.parse(localStorage.getItem(Storage) ?? "{}")}} catch (_) {/* optional */}
    const save = () => {
        try {localStorage.setItem(Storage, JSON.stringify(settings))} catch (_) {/* optional */}
        update()
    }
    const target = () => Targets.find(entry => entry.id === settings.target) ?? Targets[3]
    /** The frame ratio and the long side the render will use */
    const frame = (): [number, number] => {
        const entry = target()
        if (entry.id === "page") {
            const [w, h] = PageFrame.output(pageRatio())
            return [w / h, Math.max(w, h)]
        }
        if (entry.id === "custom") {return [settings.width / settings.height, Math.max(settings.width, settings.height)]}
        return [entry.ratio, entry.longSide]
    }
    // the viewport's frame, or the preview's own shape when it fits the window
    const pageRatio = () => studio.ratio > 0 ? studio.ratio : (studio.renderer?.width ?? 16) / Math.max(1, studio.renderer?.height ?? 9)
    const applyFrame = () => {
        // the page's own frame is already on screen
        if (target().id === "page") {return}
        const [ratio] = frame()
        if (Math.abs(studio.ratio - ratio) > 1e-6) {studio.ratio = ratio}
    }

    const targetCards = Targets.map(entry => {
        const shape: HTMLElement = <span className="target-shape"/>
        const width = entry.ratio < 0 ? 26 : entry.ratio >= 1 ? 30 : Math.round(30 * entry.ratio)
        const height = entry.ratio < 0 ? 20 : entry.ratio >= 1 ? Math.round(30 / entry.ratio) : 30
        shape.style.width = `${width}px`
        shape.style.height = `${height}px`
        if (entry.ratio < 0) {shape.classList.add("free")}
        const detail: HTMLElement = <span>{entry.detail}</span>
        const card: HTMLButtonElement = (
            <button className="target" onclick={() => {
                settings.target = entry.id
                save()
                applyFrame()
            }}>
                <span className="target-frame">{shape}</span>
                <span className="target-text"><strong>{entry.name}</strong>{detail}</span>
            </button>
        )
        return {entry, card, detail}
    })
    const number = (label: string, min: number, max: number, step: number, get: () => number, set: (value: number) => void,
                    unit = "", placeholder = "") => {
        const input: HTMLInputElement = (
            <input type="number" min={String(min)} max={String(max)} step={String(step)} aria-label={label} placeholder={placeholder}
                   onchange={() => {
                       if (Number.isFinite(input.valueAsNumber)) {set(Math.min(max, Math.max(min, input.valueAsNumber)))} else {set(0)}
                       save()
                   }}/>
        )
        const element: HTMLElement = <label className="field"><span>{label}</span>{input}{unit !== "" && <em>{unit}</em>}</label>
        return {element, update: () => {if (document.activeElement !== input) {input.value = get() === 0 && placeholder !== "" ? "" : String(get())}}}
    }
    const width = number("Width", 16, 7680, 2, () => settings.width, value => settings.width = even(value), "px")
    const height = number("Height", 16, 7680, 2, () => settings.height, value => settings.height = even(value), "px")
    const swap: HTMLButtonElement = (
        <button className="quiet" title="Swap width and height" onclick={() => {
            [settings.width, settings.height] = [settings.height, settings.width]
            save()
            applyFrame()
        }}>Swap</button>
    )
    const custom: HTMLElement = <div className="custom-size">{width.element}<span className="times">×</span>{height.element}{swap}</div>
    const segmented = <T extends string | number>(values: ReadonlyArray<readonly [string, T, string?]>, get: () => T, set: (value: T) => void) => {
        const buttons = values.map(([label, value, hint]) => {
            const button: HTMLButtonElement = <button className="segment" title={hint ?? label} onclick={() => {
                set(value)
                save()
            }}>{label}</button>
            return {button, value}
        })
        return {
            element: <div className="segmented wide">{buttons.map(({button}) => button)}</div> as HTMLElement,
            update: () => buttons.forEach(({button, value}) => setOn(button, value === get()))
        }
    }
    // the sound codec the browser can really make: AAC in Chrome, Edge and Safari, Opus where AAC is missing
    let mp4Sound = "AAC"
    void Studio.mp4AudioCodec().then(codec => {
        mp4Sound = codec === "opus" ? "Opus" : "AAC"
        if (codec === "opus") {
            format.element.querySelectorAll<HTMLButtonElement>("button").forEach(button => {
                button.title = button.title.replace("with AAC", "with Opus (this browser cannot make AAC)")
            })
        }
    })
    const format = segmented<VideoFormat>([
        ["MP4", "mp4", "H.264 with AAC, opens everywhere"],
        ["MOV", "mov", "H.264 with AAC in QuickTime, for Final Cut and Premiere"],
        ["WebM", "webm", "VP9 with Opus"],
        ["GIF", "gif", "Plays inline on Discord, forums and KVR. No sound, up to 960 px"],
        ["PNG zip", "png", "Numbered frames and the music in one zip, for editors"]], () => settings.format, value => settings.format = value)
    const quality = segmented<number>(Qualities, () => settings.passes, value => settings.passes = value)
    const samples = number("Samples", 1, 256, 1, () => settings.passes, value => settings.passes = Math.round(value))
    const shutter = segmented<number>(Shutters, () => settings.shutter, value => settings.shutter = value)
    const angle = number("Angle", 0, 720, 1, () => settings.shutter, value => settings.shutter = Math.round(value), "°")
    const fps: HTMLSelectElement = (
        <select aria-label="Frame rate" onchange={() => studio.animation.fps = Number(fps.value)}>
            {FrameRates.map(rate => <option value={String(rate)}>{`${rate} fps`}</option>)}
        </select>
    )
    const bitrate = number("Bitrate", 0, 200, 1, () => settings.bitrate, value => settings.bitrate = value, "Mbit/s", "Auto")
    const name: HTMLInputElement = (
        <input type="text" aria-label="File name" spellcheck={false} onchange={() => studio.projectName = name.value}/>
    )

    const summary: HTMLElement = <p className="render-summary"/>
    const bar: HTMLElement = <span className="progress-fill"/>
    const progress: HTMLElement = <div className="progress">{bar}</div>
    progress.hidden = true
    const status: HTMLElement = <p className="render-status"/>
    const still: HTMLButtonElement = (
        <button onclick={() => {
            applyFrame()
            studio.savePng(frame()[1], frame()[0])
        }}>Save still PNG</button>
    )
    const toggle = (label: string, read: () => boolean, write: (value: boolean) => void) => {
        const input: HTMLInputElement = <input type="checkbox" onchange={() => {
            write(input.checked)
            save()
        }}/>
        return {element: <label className="render-check">{input}<span>{label}</span></label> as HTMLElement, update: () => input.checked = read()}
    }
    const every = toggle("All three frames: 9:16, 1:1 and 16:9", () => settings.every, value => settings.every = value)
    const loud = toggle("Music at -14 LUFS for Instagram, YouTube and TikTok", () => settings.loudness, value => settings.loudness = value)
    const render: HTMLButtonElement = (
        <button className="cta" onclick={() => {
            if (studio.isExporting) {return studio.cancelExport()}
            if (settings.every && settings.format !== "png" && settings.format !== "gif") {
                studio.exportFormats(EveryFormat, settings.format, settings.passes, settings.shutter, settings.bitrate * 1e6, settings.loudness)
                return
            }
            applyFrame()
            studio.exportVideo(frame()[1], settings.format, settings.passes, settings.shutter, settings.bitrate * 1e6, frame()[0],
                {loudness: settings.loudness})
        }}>
            <Icon name="render" size={16}/><span>Render video</span>
        </button>
    )
    const close: HTMLButtonElement = (
        <button className="quiet icon-only" aria-label="Close" onclick={() => dialog.close()}><Icon name="close" size={18}/></button>
    )
    const dialog: HTMLDialogElement = (
        <dialog className="render-dialog" aria-label="Render">
            <header>
                <div>
                    <h2>Render</h2>
                    <p>Pick where the clip goes or type any size. The viewport switches to that frame.</p>
                </div>
                {close}
            </header>
            <div className="target-grid">{targetCards.map(({card}) => card)}</div>
            {custom}
            <div className="render-options">
                <div className="option"><span>Format</span>{format.element}</div>
                <div className="option"><span>Quality</span><div className="option-row">{quality.element}{samples.element}</div></div>
                <div className="option"><span>Motion blur</span><div className="option-row">{shutter.element}{angle.element}</div></div>
                <div className="option"><span>Video</span><div className="option-row">{fps}{bitrate.element}</div></div>
                <div className="option"><span>Deliver</span><div className="option-col">{every.element}{loud.element}</div></div>
                <div className="option"><span>File name</span><div className="option-row">{name}<em className="ext"/></div></div>
            </div>
            {summary}
            {progress}
            {status}
            <footer>{still}{render}</footer>
        </dialog>
    )
    dialog.addEventListener("click", event => {
        if (event.target === dialog && !studio.isExporting) {dialog.close()}
    })
    dialog.addEventListener("cancel", event => {
        if (studio.isExporting) {event.preventDefault()}
    })

    const update = () => {
        const entry = target()
        targetCards.forEach(({entry: card, card: element, detail}) => {
            setOn(element, card.id === entry.id)
            if (card.id === "page") {
                const [w, h] = PageFrame.output(pageRatio())
                detail.textContent = `${w} × ${h} · ${PageFrame.get().scale}×`
            }
        })
        custom.hidden = entry.id !== "custom"
        ;[format, quality, shutter, width, height, samples, angle, bitrate, every, loud].forEach(control => control.update())
        const batch = settings.every && settings.format !== "png" && settings.format !== "gif"
        targetCards.forEach(({card}) => card.classList.toggle("muted", batch))
        fps.value = String(studio.animation.fps)
        if (document.activeElement !== name) {name.value = studio.projectName}
        dialog.querySelector(".ext")!.textContent = settings.format === "png" ? "-frames.zip" : `.${settings.format}`
        const {animation} = studio
        const [ratioSetting, longSide] = frame()
        const ratio = ratioSetting === 0 ? (studio.renderer?.width ?? 16) / (studio.renderer?.height ?? 9) : ratioSetting
        const side = settings.format === "gif" ? Math.min(longSide, GifLongSide) : longSide
        const w = ratio >= 1 ? side : even(side * ratio)
        const h = ratio >= 1 ? even(side / ratio) : side
        const frames = animation.frameCount
        const seconds = frames / animation.fps
        const audio = studio.audio !== null && !studio.audioSettings.muted
        // loudness needs music that plays: greyed out, with the reason, when there is none or it is muted
        const loudInput = loud.element.querySelector("input")!
        loudInput.disabled = !audio
        loud.element.classList.toggle("disabled", !audio)
        loud.element.title = audio ? "" : studio.audio === null ? "Load music in the Audio panel first" : "The music is muted"
        const rate = settings.bitrate > 0 ? `${settings.bitrate} Mbit/s` : "auto bitrate"
        summary.replaceChildren(
            ...[batch ? "3 files: 1080 × 1920, 1080 × 1080, 1920 × 1080" : `${w} × ${h}`, `${frames} frames`, `${seconds.toFixed(2)} s at ${animation.fps} fps`, `${settings.passes} samples`,
                settings.format === "png" ? `PNG zip${audio ? " + WAV" : ""}`
                    : settings.format === "gif" ? "GIF, no sound"
                        : settings.format === "webm" ? `VP9${audio ? " + Opus" : ""}, ${rate}` : `H.264${audio ? ` + ${mp4Sound}` : ""}, ${rate}`,
                settings.shutter > 0 ? `${settings.shutter}° shutter` : "No motion blur",
                ...(settings.loudness && audio && settings.format !== "gif" ? ["-14 LUFS, peaks under -1 dB"] : [])]
                .map(text => <span>{text}</span>))
        render.querySelector("span")!.textContent = studio.isExporting ? "Cancel render" : settings.format === "png" ? "Render frames" : settings.format === "gif" ? "Render GIF" : "Render video"
        render.classList.toggle("cancel", studio.isExporting)
        still.disabled = studio.isBusy
        close.disabled = studio.isExporting
        targetCards.forEach(({card}) => card.disabled = studio.isBusy)
    }
    lifecycle.ownAll(
        studio.subscribeBusy(() => update()),
        studio.subscribeState(() => update()),
        studio.animation.subscribeChanges(() => update()),
        studio.subscribeProgress(value => {
            progress.hidden = value <= 0
            bar.style.transform = `scaleX(${value.toFixed(4)})`
        }),
        studio.subscribeMessage(text => {if (dialog.open) {status.textContent = text}})
    )
    update()

    const open = () => {
        if (dialog.open) {return}
        // it always opens on what the page is set to; any other destination is one click away
        settings.target = "page"
        save()
        status.textContent = ""
        update()
        dialog.showModal()
        render.focus()
    }
    Actions.add(
        {id: "render", label: "Render video…", group: "Export", shortcut: "Ctrl E", run: open},
        {id: "still", label: "Save still PNG", group: "Export", keywords: "image screenshot", run: () => {
            applyFrame()
            studio.savePng(frame()[1], frame()[0])
        }},
        ...Targets.filter(entry => entry.id !== "custom" && entry.id !== "page").map(entry => ({
            id: `target-${entry.id}`, label: `Frame for ${entry.name}`, group: "Export", keywords: entry.detail.toLowerCase(),
            run: () => {
                settings.target = entry.id
                save()
                applyFrame()
            }
        }))
    )
    return {dialog, open}
}
