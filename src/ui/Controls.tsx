import {Lifecycle} from "@opendaw/lib-std"
import {Html} from "@opendaw/lib-dom"
import {createElement} from "@opendaw/lib-jsx"
import {Capture} from "@/capture"
import {Advanced, Defaults, lookOnly, NumberKey, OverlayCount, SliderGroups, Stylised, Values} from "@/params"
import {BlendMode, BlendModes, Placement, RevealDirection} from "@/renderer"
import {DefaultShape, ShapeKind, ShapeKinds} from "@/shape"
import {LayerMove, LayerMoves, Studio, TitlePreset, TitlePresets} from "@/studio"
import {DefaultText, TextFont, TextFonts, TextSpec, TextWeights} from "@/text"
import {Fonts, FontTypes} from "@/fonts"
import {Modulator, ModulatorCount, ModulatorTargets} from "@/modulate"
import {Slot} from "@/renderer"
import {Actions} from "@/ui/actions"
import {Icon} from "@/ui/icons"
import {BrandSection} from "@/ui/BrandSection"
import {ResourcesSection} from "@/ui/ResourcesSection"
import {Pad, Slider} from "@/ui/Slider"
import {Locks} from "@/locks"
import {DeviceFrame, DeviceFrames} from "@/device"
import {setOn} from "@/ui/state"
import {Reveal} from "@/ui/reveal"
import {Workspace} from "@/ui/workspace"

type Construct = { lifecycle: Lifecycle, studio: Studio }

export const MediaTypes = "image/*,video/*,.mp4,.m4v,.mov,.webm"

/** Offset, speed, trim and loop of a moving layer. Shown only for animated GIFs and videos. */
const LayerTiming = ({lifecycle, studio, slot}: { lifecycle: Lifecycle, studio: Studio, slot: Slot }) => {
    const field = (label: string, key: "offset" | "speed" | "trimIn" | "trimOut", stepValue: string, title: string) => {
        const input: HTMLInputElement = (
            <input type="number" step={stepValue} aria-label={label} title={title}
                   onchange={() => {
                       if (Number.isFinite(input.valueAsNumber)) {studio.setTiming(slot, {[key]: input.valueAsNumber})}
                   }}/>
        )
        return [input, <label className="field"><span>{label}</span>{input}</label>] as const
    }
    const [offset, offsetField] = field("Offset s", "offset", "0.1", "Starts the layer later on the timeline, negative starts earlier")
    const [speed, speedField] = field("Speed ×", "speed", "0.1", "Plays the layer faster or slower")
    const [trimIn, trimInField] = field("Trim in s", "trimIn", "0.1", "Skips the start of the layer")
    const [trimOut, trimOutField] = field("Trim out s", "trimOut", "0.1", "Ends the layer early, 0 plays to the end")
    const loop: HTMLInputElement = (
        <input type="checkbox" onchange={() => studio.setTiming(slot, {loop: loop.checked})}/>
    )
    const element: HTMLElement = (
        <div className="timing">
            {offsetField}{speedField}{trimInField}{trimOutField}
            <label className="switch">Loop{loop}</label>
        </div>
    )
    const update = () => {
        const timing = studio.timing(slot)
        element.hidden = studio.media(slot)?.isAnimated !== true
        for (const [input, value] of [[offset, timing.offset], [speed, timing.speed], [trimIn, timing.trimIn], [trimOut, timing.trimOut]] as const) {
            if (document.activeElement !== input) {input.value = String(value)}
        }
        loop.checked = timing.loop
    }
    lifecycle.own(studio.subscribeLayers(update))
    update()
    return element
}

/** Music for the clip: plays with the timeline and goes into the exported video. */
const AudioSection = ({lifecycle, studio}: { lifecycle: Lifecycle, studio: Studio }) => {
    const file: HTMLInputElement = (
        <input type="file" accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg,.flac" onchange={async () => {
            await studio.loadAudio(file.files?.[0])
            file.value = ""
        }}/>
    )
    const remove: HTMLButtonElement = <button className="quiet" onclick={() => studio.removeAudio()}>Remove</button>
    const info: HTMLElement = <p className="media-info"/>
    // the picture's own sound, where people look for sound; greyed out until the picture is a video
    const videoOn: HTMLInputElement = <input type="checkbox" onchange={() => studio.setVideoSound(videoOn.checked)}/>
    const videoState: HTMLElement = <span className="video-sound-state"/>
    const videoRow: HTMLElement = <label className="switch video-sound" title="Play the sound of the video, or mute it">Video sound{videoState}{videoOn}</label>
    const videoNote: HTMLElement = <p className="hint">Load a video as the picture to use its sound.</p>
    const field = (label: string, key: "offset" | "trimIn" | "trimOut" | "fadeIn" | "fadeOut", step: string, title: string) => {
        const input: HTMLInputElement = (
            <input type="number" step={step} aria-label={label} title={title} onchange={() => {
                if (Number.isFinite(input.valueAsNumber)) {studio.setAudio({[key]: input.valueAsNumber})}
            }}/>
        )
        return [input, <label className="field"><span>{label}</span>{input}</label>] as const
    }
    const [trimIn, trimInField] = field("Start in song (s)", "trimIn", "0.05", "Where in the song the music begins, skips the intro")
    const [trimOut, trimOutField] = field("End in song (s, 0 = end)", "trimOut", "0.05", "Where in the song the music ends, 0 plays to the end")
    const [offset, offsetField] = field("Song starts at (s)", "offset", "0.05", "Timeline time of the very start of the song, drag the clip in the dope sheet to set it")
    const [fadeIn, fadeInField] = field("Fade in (s)", "fadeIn", "0.1", "Fades in from the start of the play range")
    const [fadeOut, fadeOutField] = field("Fade out (s)", "fadeOut", "0.1", "Fades out to the end of the play range")
    const loop: HTMLInputElement = <input type="checkbox" onchange={() => studio.setAudio({loop: loop.checked})}/>
    const muted: HTMLInputElement = <input type="checkbox" onchange={() => studio.setAudio({muted: muted.checked})}/>
    const volume = SliderGroups.find(({name}) => name === "Audio")!.sliders[0]
    const fit: HTMLButtonElement = (
        <button title="Sets the length and the play range to the trimmed music" onclick={() => studio.fitToMusic()}>Fit to music</button>
    )
    const bars: HTMLButtonElement = (
        <button title="Rounds the play range to whole bars, so the clip starts and ends on the beat" onclick={() => studio.roundToBars()}>Round to bars</button>
    )
    const settings: HTMLElement = (
        <div className="audio-settings">
            <Slider lifecycle={lifecycle} studio={studio} def={volume}/>
            <div className="timing single">
                {trimInField}{trimOutField}{offsetField}
                {fadeInField}{fadeOutField}
                <label className="switch">Loop the trimmed part{loop}</label>
                <label className="switch">Mute the music, also in the render{muted}</label>
            </div>
            <div className="row">{fit}{bars}</div>
        </div>
    )
    const update = () => {
        const track = studio.audio
        const values = studio.audioSettings
        info.textContent = track?.label ?? "No music yet. Drop a song anywhere on the page or open one."
        remove.hidden = track === null
        settings.hidden = track === null
        bars.disabled = track?.beats == null
        for (const [input, value] of [[trimIn, values.trimIn], [trimOut, values.trimOut], [offset, values.offset],
            [fadeIn, values.fadeIn], [fadeOut, values.fadeOut]] as const) {
            if (document.activeElement !== input) {input.value = String(Math.round(value * 1000) / 1000)}
        }
        loop.checked = values.loop
        muted.checked = values.muted
        const isVideo = studio.media("plugin")?.isAnimated === true
        videoOn.disabled = !isVideo
        videoRow.classList.toggle("disabled", !isVideo)
        videoOn.checked = studio.audioIsVideoSound && !values.muted
        videoState.textContent = !isVideo ? "" : videoOn.checked ? "On" : "Off (muted)"
        videoNote.hidden = isVideo
    }
    lifecycle.ownAll(
        studio.subscribeLayers(update),
        studio.subscribeState(update),
        studio.subscribeBusy(busy => [file, fit, bars].forEach(control => control.disabled = busy))
    )
    update()
    return (
        <section className="audio">
            <h2>Audio</h2>
            {videoRow}
            {videoNote}
            <div className="media-box">
                <div className="row"><label className="file">Open audio{file}</label>{remove}</div>
                {info}
                {settings}
            </div>
        </section>
    )
}

/**
 * What moves by itself: the speed ramp (slow motion into a detail), and up to four modulators,
 * each moving one setting with a smooth wiggle or with the loudness of the music.
 */
const MotionSection = ({lifecycle, studio}: { lifecycle: Lifecycle, studio: Studio }) => {
    const ramp = SliderGroups.find(({name}) => name === "Time")!.sliders[0]
    const rows = Array.from({length: ModulatorCount}, (_, index) => {
        const target: HTMLSelectElement = (
            <select aria-label={`Setting to move ${index + 1}`} onchange={() => studio.setModulator(index, {target: target.value as NumberKey | ""})}>
                <option value="">Nothing</option>
                {ModulatorTargets.map(([key, label]) => <option value={key}>{label}</option>)}
            </select>
        )
        const kind: HTMLSelectElement = (
            <select aria-label={`How it moves ${index + 1}`} onchange={() => studio.setModulator(index, {kind: kind.value as Modulator["kind"]})}>
                <option value="wiggle">Wiggle</option>
                <option value="audio">Music pulse</option>
            </select>
        )
        const range = (label: string, min: number, max: number, step: number, key: "amount" | "speed", unit: string) => {
            const output: HTMLOutputElement = <output/>
            const input: HTMLInputElement = (
                <input type="range" min={String(min)} max={String(max)} step={String(step)} aria-label={label}
                       oninput={() => studio.setModulator(index, {[key]: input.valueAsNumber})}/>
            )
            const row: HTMLElement = <label className="mod-range"><span>{label}</span>{input}{output}</label>
            return {row, input, output, unit}
        }
        const amount = range("Amount", 0, 1, 0.01, "amount", "%")
        const speed = range("Speed", 0.05, 8, 0.05, "speed", " Hz")
        const card: HTMLElement = (
            <div className="modulator">
                <div className="row mod-labels"><span>Setting to move</span><span>How it moves</span></div>
                <div className="row">{target}{kind}</div>
                {amount.row}{speed.row}
            </div>
        )
        const update = () => {
            const modulator = studio.modulators[index]
            target.value = modulator.target
            kind.value = modulator.kind
            amount.input.valueAsNumber = modulator.amount
            amount.output.textContent = `${Math.round(modulator.amount * 100)}%`
            amount.input.style.setProperty("--fill", `${modulator.amount * 100}%`)
            speed.input.valueAsNumber = modulator.speed
            speed.output.textContent = `${modulator.speed.toFixed(2)} Hz`
            speed.input.style.setProperty("--fill", `${(modulator.speed - 0.05) / 7.95 * 100}%`)
            // an empty slot is just its two menus; the amounts show once a setting is picked
            const off = modulator.target === ""
            amount.row.hidden = off
            speed.row.hidden = off || modulator.kind === "audio"
            kind.disabled = off
            card.classList.toggle("off", off)
        }
        return {card, update}
    })
    const update = () => rows.forEach(({update}) => update())
    lifecycle.own(studio.subscribeState(update))
    update()
    return (
        <section className="motion">
            <h3 className="sub">Speed ramp</h3>
            <p className="hint">Slow motion for the camera. Set a key at 1, a key below 1 where you want it slow, and a key at 1 again after. Videos and music keep their own speed.</p>
            <div className="sliders"><Slider lifecycle={lifecycle} studio={studio} def={ramp}/></div>
            <h3 className="sub">Automatic movement</h3>
            <p className="hint">Makes a setting move by itself, with no keys. Pick the setting, for example Zoom or Turn, then how it moves:
                Wiggle drifts it gently like a handheld camera, Music pulse pushes it with the loudness of your song so it hits on the beat.
                Amount is how far it moves.</p>
            {rows.map(({card}) => card)}
        </section>
    )
}

/**
 * Up to eight pictures or videos on top of the main one. Each is a card: select it to edit,
 * Alt + drag on the picture moves the selected layer, Alt + scroll sizes it.
 */
// a layer range previews while it is dragged: at most one redraw per frame, the latest value wins,
// and the whole drag stays one undo step
const liveRange = (studio: Studio, apply: (value: number) => Promise<void>) => {
    let pending: number | null = null, last = Number.NaN, frame = 0, busy = false, held = false, letGo = false
    const settle = () => {
        if (!held) {last = Number.NaN; return}
        if (busy || pending !== null || frame !== 0) {letGo = true; return}
        held = letGo = false
        studio.history.hold(false)
    }
    const pump = async () => {
        frame = 0
        if (busy || pending === null) {return}
        const value = pending
        pending = null
        busy = true
        try {await apply(value)} finally {busy = false}
        if (pending !== null) {frame = requestAnimationFrame(pump)} else if (letGo) {settle()}
    }
    const push = (value: number) => {
        if (value === last) {return}
        last = pending = value
        if (frame === 0 && !busy) {frame = requestAnimationFrame(pump)}
    }
    const hold = () => {
        if (held) {return}
        held = true
        last = Number.NaN
        studio.history.hold(true)
        const up = () => {
            window.removeEventListener("pointerup", up)
            window.removeEventListener("pointercancel", up)
            settle()
        }
        window.addEventListener("pointerup", up)
        window.addEventListener("pointercancel", up)
    }
    return {push, hold, settle, get dragging() {return held}}
}

const LayersSection = ({lifecycle, studio}: { lifecycle: Lifecycle, studio: Studio }) => {
    const add: HTMLInputElement = (
        <input type="file" accept={MediaTypes} onchange={async () => {
            await studio.loadOverlay(add.files?.[0])
            add.value = ""
        }}/>
    )
    const addLabel: HTMLElement = <label className="file">+ Add image or video{add}</label>
    const addText: HTMLButtonElement = (
        <button title="A title, a label or a caption, animated like any layer" onclick={() => studio.addText({...DefaultText})}>+ Add text</button>
    )
    const addShape: HTMLButtonElement = (
        <button title="A ring, box, underline or arrow to point at a part of the interface; it draws itself on with Reveal"
                onclick={() => studio.addShape({...DefaultShape})}>+ Add shape</button>
    )
    // ready-made animated titles, added at the playhead
    const titlePick: HTMLSelectElement = (
        <select aria-label="Add an animated title" title="Add a ready-made animated title at the playhead" onchange={() => {
            const preset = titlePick.value as TitlePreset
            titlePick.value = ""
            if (preset) {void studio.addTitle(preset)}
        }}>
            <option value="">+ Title preset…</option>
            {TitlePresets.map(([id, label]) => <option value={id}>{label}</option>)}
        </select>
    )
    const adders: HTMLElement = <div className="row adders">{addLabel}{addText}{addShape}{titlePick}</div>
    const cards = Array.from({length: OverlayCount}, (_, index) => {
        // the name opens and closes the layer's settings, by pointer or keyboard
        const name: HTMLButtonElement = <button className="layer-name" aria-expanded="false"
                                                onclick={() => studio.selectOverlay(studio.selectedOverlay === index ? -1 : index)}/>
        const placement: HTMLSelectElement = (
            <select aria-label={`Placement of layer ${index + 1}`} onchange={() => studio.setOverlayState(index, {placement: placement.value as Placement})}>
                <option value="surface">On picture</option>
                <option value="screen">On screen</option>
            </select>
        )
        const visible: HTMLButtonElement = (
            <button className="quiet visibility" title="Show or hide this layer"
                    onclick={() => studio.setOverlayState(index, {visible: !studio.overlay(index).state.visible})}>Hide</button>
        )
        const remove: HTMLButtonElement = (
            <button className="quiet" title="Remove this layer" aria-label={`Remove layer ${index + 1}`} onclick={() => studio.removeOverlay(index)}>×</button>
        )
        const replace: HTMLInputElement = (
            <input type="file" accept={MediaTypes} onchange={async () => {
                await studio.loadOverlay(replace.files?.[0], index)
                replace.value = ""
            }}/>
        )
        const replaceLabel: HTMLElement = <label className="file replace">Replace{replace}</label>
        // the stack order: the top of the list is in front, like layers in Photoshop
        const forward: HTMLButtonElement = (
            <button className="quiet icon-only order" aria-label="Move layer up" title="Move up: in front of the layer above"
                    onclick={() => studio.reorderOverlay(index, 1)}><Icon name="chevron-up" size={14}/></button>
        )
        const backward: HTMLButtonElement = (
            <button className="quiet icon-only order" aria-label="Move layer down" title="Move down: behind the layer below"
                    onclick={() => studio.reorderOverlay(index, -1)}><Icon name="chevron-down" size={14}/></button>
        )
        const header: HTMLElement = (
            <div className="layer-head" onclick={(event: MouseEvent) => {
                if ((event.target as HTMLElement).closest("button, select, label") === null) {
                    studio.selectOverlay(studio.selectedOverlay === index ? -1 : index)
                }
            }}>
                <span className="layer-number">{String(index + 1)}</span>{name}{forward}{backward}{visible}{remove}
            </div>
        )
        const timingField = (label: string, key: "offset" | "speed" | "trimIn" | "trimOut", step: string) => {
            const input: HTMLInputElement = (
                <input type="number" step={step} aria-label={label} onchange={() => {
                    if (Number.isFinite(input.valueAsNumber)) {
                        studio.setOverlayState(index, {timing: {...studio.overlay(index).state.timing, [key]: input.valueAsNumber}})
                    }
                }}/>
            )
            return [input, <label className="field"><span>{label}</span>{input}</label>] as const
        }
        const fields = [timingField("Offset s", "offset", "0.1"), timingField("Speed ×", "speed", "0.1"),
            timingField("Trim in s", "trimIn", "0.1"), timingField("Trim out s", "trimOut", "0.1")] as const
        const loop: HTMLInputElement = (
            <input type="checkbox" onchange={() => studio.setOverlayState(index, {timing: {...studio.overlay(index).state.timing, loop: loop.checked}})}/>
        )
        const timing: HTMLElement = (
            <div className="timing">{fields.map(([, field]) => field)}<label className="switch">Loop{loop}</label></div>
        )
        let typing: ReturnType<typeof setTimeout> | undefined
        // text layers: what it says and how it looks, drawn again on every change
        const content: HTMLTextAreaElement = (
            <textarea className="text-content" aria-label="Text" rows={2} spellcheck={false}
                      oninput={() => {
                          // the picture follows the typing, a moment after the last key
                          clearTimeout(typing)
                          typing = setTimeout(() => studio.updateText(index, {content: content.value}), 180)
                      }}
                      onchange={() => {
                          clearTimeout(typing)
                          studio.updateText(index, {content: content.value})
                      }}
                      onkeydown={(event: KeyboardEvent) => event.stopPropagation()}/>
        )
        // your own fonts sit under the built-in ones, the last entry loads another
        const fontFile: HTMLInputElement = (
            <input type="file" accept={FontTypes} className="font-file" onchange={async () => {
                const file = fontFile.files?.[0]
                fontFile.value = ""
                if (file === undefined) {return}
                try {
                    const family = await Fonts.add(file)
                    await studio.updateText(index, {font: family})
                    studio.showMessage(`${family} loaded. It stays in this browser for your next shots.`)
                } catch (reason) {
                    console.warn(reason)
                    studio.showMessage("That file could not be loaded as a font. Use TTF, OTF, WOFF or WOFF2.")
                }
            }}/>
        )
        fontFile.hidden = true
        const font: HTMLSelectElement = (
            <select aria-label="Font" onchange={() => {
                if (font.value === "__load") {
                    font.value = studio.overlay(index).state.text?.font ?? "Geist"
                    fontFile.click()
                    return
                }
                studio.updateText(index, {font: font.value as TextFont})
            }}/>
        )
        const fillFonts = () => {
            const current = studio.overlay(index).state.text?.font ?? "Geist"
            const own = Fonts.list()
            // a project may name a font this browser does not have yet
            const missing = !TextFonts.includes(current) && !own.includes(current) ? [current] : []
            font.replaceChildren(
                <optgroup label="Built in">{TextFonts.map(name => <option value={name}>{name}</option>)}</optgroup>,
                ...(own.length + missing.length > 0 ? [<optgroup label="Your fonts">
                    {own.map(name => <option value={name}>{name}</option>)}
                    {missing.map(name => <option value={name}>{`${name} (not loaded)`}</option>)}
                </optgroup>] : []),
                <option value="__load">Load font…</option>
            )
            font.value = current
        }
        lifecycle.own(Fonts.subscribe(fillFonts))
        fillFonts()
        const weight: HTMLSelectElement = (
            <select aria-label="Weight" onchange={() => studio.updateText(index, {weight: Number(weight.value)})}>
                {TextWeights.map(([value, label]) => <option value={String(value)}>{label}</option>)}
            </select>
        )
        const align: HTMLSelectElement = (
            <select aria-label="Alignment" onchange={() => studio.updateText(index, {align: align.value as TextSpec["align"]})}>
                <option value="left">Left</option><option value="center">Centre</option><option value="right">Right</option>
            </select>
        )
        const color: HTMLInputElement = (
            <input type="color" aria-label="Text color" title="Text color" onchange={() => studio.updateText(index, {color: color.value})}/>
        )
        const italic: HTMLInputElement = <input type="checkbox" onchange={() => studio.updateText(index, {italic: italic.checked})}/>
        // hollow letters: only the outline shows, in the text color, as thick as Outline
        const hollow: HTMLInputElement = <input type="checkbox" onchange={() => studio.updateText(index, {fill: !hollow.checked})}/>
        const styleRange = (label: string, key: "shadow" | "glow" | "outline") => {
            const live = liveRange(studio, value => studio.updateText(index, {[key]: value}))
            const input: HTMLInputElement = (
                <input type="range" min="0" max="1" step="0.01" aria-label={label}
                       onpointerdown={() => live.hold()}
                       oninput={() => {
                           input.style.setProperty("--fill", `${input.valueAsNumber * 100}%`)
                           live.push(input.valueAsNumber)
                       }}
                       onchange={() => {
                           live.push(input.valueAsNumber)
                           live.settle()
                       }}/>
            )
            return {input, live, row: <label className="mod-range"><span>{label}</span>{input}</label> as HTMLElement}
        }
        const shadow = styleRange("Shadow", "shadow"), glow = styleRange("Glow", "glow"), outline = styleRange("Outline", "outline")
        // a gradient fill: from the text color to a second one, in one of four directions
        const gradientOn: HTMLInputElement = (
            <input type="checkbox" onchange={() => studio.updateText(index, {gradient: gradientOn.checked ? gradientColor.value : null})}/>
        )
        const gradientColor: HTMLInputElement = (
            <input type="color" value="#4da3ff" aria-label="Gradient end color" title="The color the letters run to"
                   onchange={() => studio.updateText(index, {gradient: gradientColor.value})}/>
        )
        const gradientAngle: HTMLSelectElement = (
            <select aria-label="Gradient direction" onchange={() => studio.updateText(index, {gradientAngle: Number(gradientAngle.value)})}>
                <option value="0">Left to right</option><option value="90">Top to bottom</option>
                <option value="45">Diagonal down</option><option value="315">Diagonal up</option>
            </select>
        )
        const outlineColor: HTMLInputElement = (
            <input type="color" aria-label="Outline color" title="Outline color" onchange={() => studio.updateText(index, {outlineColor: outlineColor.value})}/>
        )
        const textEditor: HTMLElement = (
            <div className="text-editor">
                {content}
                <div className="row">{font}{weight}{fontFile}</div>
                <div className="row">{align}<label className="switch">Italic{italic}</label>{color}</div>
                {shadow.row}{glow.row}
                <div className="row outline-row">{outline.row}{outlineColor}</div>
                <label className="switch">Outline only, no fill{hollow}</label>
                <div className="row gradient-row"><label className="switch">Gradient{gradientOn}</label>{gradientAngle}{gradientColor}</div>
            </div>
        )
        // shape layers: which shape, its color, line and width
        const shapeKind: HTMLSelectElement = (
            <select aria-label="Shape" onchange={() => studio.updateShape(index, {kind: shapeKind.value as ShapeKind})}>
                {ShapeKinds.map(([kind, label]) => <option value={kind}>{label}</option>)}
            </select>
        )
        const shapeColor: HTMLInputElement = (
            <input type="color" aria-label="Shape color" title="Shape color" onchange={() => studio.updateShape(index, {color: shapeColor.value})}/>
        )
        const shapeFilled: HTMLInputElement = <input type="checkbox" onchange={() => studio.updateShape(index, {filled: shapeFilled.checked})}/>
        const shapeRange = (label: string, min: number, max: number, step: number, apply: (value: number) => Promise<void>) => {
            const live = liveRange(studio, apply)
            const input: HTMLInputElement = (
                <input type="range" min={String(min)} max={String(max)} step={String(step)} aria-label={label}
                       onpointerdown={() => live.hold()}
                       oninput={() => {
                           input.style.setProperty("--fill", `${(input.valueAsNumber - min) / (max - min) * 100}%`)
                           live.push(input.valueAsNumber)
                       }}
                       onchange={() => {
                           live.push(input.valueAsNumber)
                           live.settle()
                       }}/>
            )
            const set = (value: number) => {
                // a drag in progress keeps its thumb where the pointer is
                if (live.dragging) {return}
                input.valueAsNumber = value
                input.style.setProperty("--fill", `${(value - min) / (max - min) * 100}%`)
            }
            return {input, set, row: <label className="mod-range"><span>{label}</span>{input}</label> as HTMLElement}
        }
        const shapeStroke = shapeRange("Line", 0, 1, 0.01, value => studio.updateShape(index, {stroke: value}))
        const shapeRatio = shapeRange("Width", 0.25, 4, 0.05, value => studio.updateShape(index, {ratio: value}))
        const shapeEditor: HTMLElement = (
            <div className="text-editor shape-editor">
                <div className="row">{shapeKind}<label className="switch">Filled{shapeFilled}</label>{shapeColor}</div>
                {shapeStroke.row}{shapeRatio.row}
            </div>
        )
        const blend: HTMLSelectElement = (
            <select aria-label="Blend mode" title="How the layer mixes with what is under it: Screen and Add light it up, Multiply darkens"
                    onchange={() => studio.setOverlayState(index, {blend: blend.value as BlendMode})}>
                {BlendModes.map(([mode, label]) => <option value={mode}>{`Blend: ${label}`}</option>)}
            </select>
        )
        const reveal: HTMLSelectElement = (
            <select aria-label="Reveal from" title="Which side the Reveal slider wipes in from"
                    onchange={() => studio.setOverlayState(index, {reveal: reveal.value as RevealDirection})}>
                <option value="left">Reveal from left</option><option value="right">Reveal from right</option>
                <option value="top">Reveal from top</option><option value="bottom">Reveal from bottom</option>
                <option value="words">Type on by words</option><option value="letters">Type on by letters</option>
                <option value="lines">One line at a time</option>
                <option value="blur">Blur in by words</option>
                <option value="draw">Draw on</option>
            </select>
        )
        const animate: HTMLSelectElement = (
            <select aria-label="Animate this layer" title="Keys a ready-made move from the playhead"
                    onchange={() => {
                        if (animate.value !== "") {studio.animateLayer(index, animate.value as LayerMove)}
                        animate.value = ""
                        animate.blur()
                    }}>
                <option value="">Animate…</option>
                {LayerMoves.map(([move, label]) => <option value={move}>{label}</option>)}
            </select>
        )
        const group = SliderGroups.find(({name: groupName}) => groupName === `Layer ${index + 1}`)!
        const body: HTMLElement = (
            <div className="layer-body">
                {textEditor}
                {shapeEditor}
                <div className="row">{placement}{blend}{replaceLabel}</div>
                <div className="row">{animate}{reveal}</div>
                {group.sliders.map(def => <Slider lifecycle={lifecycle} studio={studio} def={def}/>)}
                {timing}
            </div>
        )
        const card: HTMLElement = <div className="layer" data-layer={String(index)}>{header}{body}</div>
        const update = () => {
            const {media, state} = studio.overlay(index)
            card.hidden = media === null
            if (media === null) {return}
            name.textContent = media.label
            name.title = media.label
            const used = (slot: number) => studio.overlay(slot).media !== null
            forward.disabled = !Array.from({length: OverlayCount - index - 1}, (_, step) => index + 1 + step).some(used)
            backward.disabled = !Array.from({length: index}, (_, slot) => slot).some(used)
            placement.value = state.placement
            visible.textContent = state.visible ? "Hide" : "Show"
            card.classList.toggle("hidden-layer", !state.visible)
            const selected = studio.selectedOverlay === index
            card.classList.toggle("selected", selected)
            body.hidden = !selected
            name.setAttribute("aria-expanded", String(selected))
            timing.hidden = !media.isAnimated
            reveal.value = state.reveal
            // typing on by words or letters only makes sense for text
            for (const option of Array.from(reveal.options)) {
                if (option.value === "words" || option.value === "letters" || option.value === "lines" || option.value === "blur") {option.hidden = state.text === null}
                if (option.value === "draw") {option.hidden = state.shape === null}
            }
            blend.value = state.blend
            const text = state.text, shape = state.shape
            textEditor.hidden = text === null
            shapeEditor.hidden = shape === null
            replaceLabel.hidden = text !== null || shape !== null
            if (shape !== null) {
                shapeKind.value = shape.kind
                shapeColor.value = shape.color
                shapeFilled.checked = shape.filled
                shapeFilled.disabled = shape.kind === "underline" || shape.kind === "arrow" || shape.kind === "dot"
                shapeStroke.set(shape.stroke)
                shapeRatio.set(shape.ratio)
                shapeRatio.row.hidden = shape.kind === "underline" || shape.kind === "arrow"
            }
            if (text !== null) {
                if (document.activeElement !== content) {content.value = text.content}
                fillFonts()
                weight.value = String(text.weight)
                align.value = text.align
                color.value = text.color
                italic.checked = text.italic
                hollow.checked = text.fill === false
                outlineColor.disabled = text.fill === false
                for (const [control, value] of [[shadow, text.shadow], [glow, text.glow], [outline, text.outline]] as const) {
                    if (control.live.dragging) {continue}
                    control.input.valueAsNumber = value
                    control.input.style.setProperty("--fill", `${value * 100}%`)
                }
                outlineColor.value = text.outlineColor
                gradientOn.checked = typeof text.gradient === "string"
                if (typeof text.gradient === "string") {gradientColor.value = text.gradient}
                gradientAngle.value = String(text.gradientAngle ?? 0)
                gradientColor.disabled = gradientAngle.disabled = !gradientOn.checked
            }
            const values = [state.timing.offset, state.timing.speed, state.timing.trimIn, state.timing.trimOut]
            fields.forEach(([input], position) => {
                if (document.activeElement !== input) {input.value = String(values[position])}
            })
            loop.checked = state.timing.loop
        }
        return {card, update}
    })
    const hint: HTMLElement = <p className="hint"/>
    const update = () => {
        cards.forEach(({update}) => update())
        const used = OverlayCount - Array.from({length: OverlayCount}, (_, index) => studio.overlay(index).media).filter(media => media === null).length
        adders.hidden = used >= OverlayCount
        hint.textContent = used === 0
            ? "Text, logos, badges, a second screen or a close-up, on the tilted picture or flat on screen."
            : `${used} of ${OverlayCount} layers. Click a layer to edit it. Alt + drag on the picture moves it, Alt + scroll sizes it.`
    }
    lifecycle.ownAll(
        studio.subscribeLayers(update),
        studio.subscribeBusy(busy => {add.disabled = busy})
    )
    update()
    return (
        <section className="layers">
            <h2>Layers</h2>
            {[...cards].reverse().map(({card}) => card)}
            {adders}
            {hint}
        </section>
    )
}

/** Common lenses on a full frame camera (24 mm tall sensor), as vertical angles of view */
const LensPresets: ReadonlyArray<number> = [24, 35, 50, 85, 135]
const lensFov = (mm: number): number => 2 * Math.atan(12 / mm) * 180 / Math.PI

type Panel = Readonly<{ name: string, icon: string, about: string, group: string, channels: ReadonlyArray<string> }>

const groupKeys = (name: string): ReadonlyArray<string> => SliderGroups.find(group => group.name === name)?.sliders.map(({key}) => key) ?? []

/** The panels of the inspector, in the order of the work: picture, look, layers, then the fine controls. */
// grouped the way a shot is made: bring in the media, set up the shot, grade it, add the music
const Panels: ReadonlyArray<Panel> = [
    {name: "Picture", icon: "picture", group: "Media", about: "The UI to shoot: a screenshot, a recording or a video", channels: []},
    {name: "Background", icon: "background", group: "Media", about: "What shows around and behind the picture", channels: groupKeys("Background")},
    {name: "Layers", icon: "layers", group: "Media", about: "Up to eight images or videos on the picture or on screen",
        channels: SliderGroups.filter(group => group.name.startsWith("Layer ")).flatMap(group => group.sliders.map(({key}) => key))},
    {name: "Camera", icon: "camera", group: "Shot", about: "Angle, distance and perspective", channels: groupKeys("Camera")},
    {name: "Lens", icon: "lens", group: "Shot", about: "Depth of field, focus and the shape of the bokeh", channels: groupKeys("Lens")},
    {name: "Light", icon: "light", group: "Shot", about: "The key light, a rim light and a gloss sweep across the glass", channels: groupKeys("Light")},
    {name: "Color", icon: "color", group: "Grade", about: "Contrast, color and tone, split tone, duotone and posterize", channels: groupKeys("Color")},
    {name: "Effects", icon: "effects", group: "Grade", about: "Screen pixels, halation, distortion, sharpening, streak flare, glitch and stylised looks from scanlines and VHS to light rays", channels: groupKeys("Effects")},
    {name: "Finish", icon: "finish", group: "Grade", about: "Exposure, bloom, vignette, grain and letterbox", channels: groupKeys("Finish")},
    {name: "Motion", icon: "spark", group: "Shot", about: "Speed ramps, wiggles and settings that follow the music", channels: ["tspeed"]},
    {name: "Audio", icon: "audio", group: "Sound", about: "Music that plays with the timeline and goes into the video", channels: ["vol"]},
    {name: "Brand", icon: "brand", group: "More", about: "Your logo, colors, font and store link, used by every workflow", channels: []},
    {name: "Resources", icon: "bookmark", group: "More", about: "Free music, sounds, fonts, pictures and icons to use in your videos", channels: []}
]
const PanelStorage = "guimeshPanel"

/**
 * The left tool rail and the inspector beside it. One panel at a time, like a real DCC app,
 * instead of one endless column; the rail shows a dot where something is animated.
 */
export const buildControls = ({lifecycle, studio}: Construct) => {
    const {params, looks} = studio
    const fill: HTMLInputElement = (
        <input type="checkbox" onchange={() => params.update({fill: fill.checked})}/>
    )
    const file: HTMLInputElement = (
        <input type="file" accept={MediaTypes} onchange={async () => {
            await studio.loadFile("plugin", file.files?.[0])
            file.value = "" // allows to pick the same file again
        }}/>
    )
    const backgroundFile: HTMLInputElement = (
        <input type="file" accept={MediaTypes} onchange={async () => {
            await studio.loadFile("background", backgroundFile.files?.[0])
            backgroundFile.value = ""
        }}/>
    )
    const removeBackground: HTMLButtonElement = (
        <button className="quiet" onclick={() => studio.removeBackground()}>Remove</button>
    )
    const color: HTMLInputElement = (
        <input type="color" aria-label="Background color" title="Color behind the picture when there is no background"
               oninput={() => params.update({bgColor: color.value})}/>
    )
    const pluginInfo: HTMLElement = <p className="media-info"/>
    // the video's own sound: on plays it as the music track, off mutes it (in the preview and the render)
    const videoSoundOn: HTMLInputElement = <input type="checkbox" onchange={() => studio.setVideoSound(videoSoundOn.checked)}/>
    const videoSoundState: HTMLElement = <span className="video-sound-state"/>
    const videoSound: HTMLElement = <label className="switch video-sound" title="Click to play the sound of the video, or to mute it">Video sound{videoSoundState}{videoSoundOn}</label>
    const backgroundInfo: HTMLElement = <p className="media-info"/>
    const capture: HTMLButtonElement = (
        <button className="capture" title="Take a still of any app window" onclick={() => studio.captureScreen()}>Capture</button>
    )
    capture.hidden = !Capture.isSupported()
    const record: HTMLButtonElement = (
        <button className="record-window" title="Record an app window while you use the plugin, it becomes the moving picture"
                onclick={() => studio.toggleRecording()}>Record</button>
    )
    record.hidden = !Capture.canRecord()
    let recordTimer: ReturnType<typeof setInterval> | undefined
    const updateRecord = () => {
        const seconds = studio.recordingSeconds
        record.textContent = studio.isRecording
            ? `Stop  ${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}` : "Record"
        setOn(record, studio.isRecording)
    }

    // --- looks
    const savedLooks: HTMLElement = <div className="looks"/>
    const importLooks: HTMLInputElement = (
        <input type="file" accept=".json,application/json" onchange={async () => {
            const picked = importLooks.files?.[0]
            importLooks.value = ""
            if (picked === undefined) {return}
            try {
                const count = await looks.addFromFile(picked)
                studio.showMessage(`Added ${count} look${count === 1 ? "" : "s"}.`)
            } catch (_) {
                studio.showMessage("That is not a looks file.")
            }
        }}/>
    )

    const device: HTMLSelectElement = (
        <select aria-label="Device frame" title="Shows the picture as the screen of an unbranded display or laptop"
                onchange={() => studio.device = device.value as DeviceFrame}>
            {DeviceFrames.map(([frame, label]) => <option value={frame}>{label}</option>)}
        </select>
    )
    lifecycle.own(studio.subscribeState(() => {device.value = studio.device}))
    device.value = studio.device

    const updateLayers = () => {
        pluginInfo.textContent = studio.media("plugin")?.label ?? ""
        videoSound.hidden = studio.media("plugin")?.isAnimated !== true
        videoSoundOn.checked = studio.audioIsVideoSound && !studio.audioSettings.muted
        videoSoundState.textContent = videoSoundOn.checked ? "On" : "Off (muted)"
        const background = studio.media("background")
        backgroundInfo.textContent = background?.label ?? "No background, the color shows instead."
        removeBackground.hidden = background === null
    }

    lifecycle.ownAll(
        params.catchupAndSubscribe(values => {
            fill.checked = values.fill
            color.value = values.bgColor
        }),
        looks.catchupAndSubscribe(list => {
            Html.empty(savedLooks)
            list.forEach((look, index) => savedLooks.append(
                <span className="look">
                    <button onclick={() => params.update(lookOnly(look.values))} title={`Apply ${look.name}, double-click the name to rename it`}
                            ondblclick={(event: MouseEvent) => {
                                // the name becomes a field: Enter keeps it, Esc cancels
                                event.preventDefault()
                                const label = (event.currentTarget as HTMLElement).querySelector(".look-name") as HTMLElement
                                const field: HTMLInputElement = <input className="look-rename" value={look.name} maxLength={40} aria-label="Look name"/>
                                // removing the field fires its blur: finish only once
                                let done = false
                                const finish = (keep: boolean) => {
                                    if (done || !field.isConnected) {return}
                                    done = true
                                    if (keep) {looks.rename(index, field.value)}
                                    // an empty name changes nothing: the old name comes back
                                    if (field.isConnected) {field.replaceWith(label)}
                                }
                                field.onkeydown = key => {
                                    key.stopPropagation()
                                    if (key.key === "Enter") {finish(true)} else if (key.key === "Escape") {finish(false)}
                                }
                                field.onclick = click => click.stopPropagation()
                                field.onblur = () => finish(true)
                                label.replaceWith(field)
                                field.focus()
                                field.select()
                            }}>
                        {look.thumb !== undefined && <img src={look.thumb} alt=""/>}<span className="look-name">{look.name}</span>
                    </button>
                    <button className="remove" aria-label={`Delete ${look.name}`}
                            onclick={() => looks.remove(index)}>×</button>
                </span>
            ))
        }),
        studio.subscribeLayers(updateLayers),
        studio.subscribeState(() => {
            updateRecord()
            clearInterval(recordTimer)
            if (studio.isRecording) {recordTimer = setInterval(updateRecord, 250)}
        }),
        {terminate: () => clearInterval(recordTimer)},
        studio.subscribeBusy(busy => {
            [file, backgroundFile, capture, color].forEach(control => control.disabled = busy)
            record.disabled = busy && !studio.isRecording
        })
    )
    updateLayers()

    const groupBody = (groupName: string) => {
        const {name, sliders} = SliderGroups.find(group => group.name === groupName)!
        return [
            name === "Background" && (
                <div className="background">
                    <div className="row">
                        <label className="file">Open background{backgroundFile}</label>
                        <label className="swatch-label"><span>Color</span>{color}</label>
                    </div>
                    <div className="row">{backgroundInfo}{removeBackground}</div>
                    <LayerTiming lifecycle={lifecycle} studio={studio} slot="background"/>
                </div>
            ),
            name === "Camera" && <Pad lifecycle={lifecycle} studio={studio} label="Position" xKey="x" yKey="y"/>,
            name === "Camera" && (
                <div className="lens-presets" role="group" aria-label="Lens">
                    <span>Lens</span>
                    {LensPresets.map(mm => (
                        <button title={`A ${mm} mm lens on a full frame camera: sets Perspective to ${lensFov(mm).toFixed(0)}°`}
                                onclick={() => params.update({fov: lensFov(mm)})}>{`${mm}`}</button>
                    ))}
                    <span className="unit">mm</span>
                </div>
            ),
            name === "Lens" && <Pad lifecycle={lifecycle} studio={studio} label="Focus point" xKey="fx" yKey="fy"/>,
            // every setting in view: the ones that shape a shot first, the finer ones under them
            <div className="sliders">{[...sliders.filter(({key}) => !Advanced.has(key)), ...sliders.filter(({key}) => Advanced.has(key))]
                .map(def => <Slider lifecycle={lifecycle} studio={studio} def={def}/>)}</div>,
            name === "Camera" && <label className="switch">Always fill the frame{fill}</label>,
            name === "Background" && <p className="hint">The background shows around the picture when “Always fill the frame” in the Camera panel is off.</p>
        ].filter(part => part !== false)
    }

    const bodies: Record<string, HTMLElement> = {
        Picture: (
            <section className="source">
                <label className="file open"><Icon name="upload" size={18}/>Open image or video{file}</label>
                <div className="pair">{capture}{record}</div>
                {pluginInfo}
                <label className="field device"><span>Device</span>{device}</label>
                <button className="crop-open" onclick={() => Actions.run("crop-picture")}>Crop to the plugin…</button>
                {videoSound}
                <LayerTiming lifecycle={lifecycle} studio={studio} slot="plugin"/>
                <ul className="tips">
                    <li><kbd>Click</kbd> the picture to set the focus</li>
                    <li><kbd>Drag</kbd> to move, <kbd>Shift</kbd> + drag to tilt, <kbd>Scroll</kbd> to zoom</li>
                    <li>Drop music or a saved project anywhere on the page</li>
                    <li>Your files stay here after a reload</li>
                </ul>
            </section>
        ),
        Layers: <LayersSection lifecycle={lifecycle} studio={studio}/>,
        Motion: <MotionSection lifecycle={lifecycle} studio={studio}/>,
        Audio: <AudioSection lifecycle={lifecycle} studio={studio}/>,
        Brand: <BrandSection lifecycle={lifecycle} studio={studio}/>,
        Resources: <ResourcesSection/>
    }
    for (const name of ["Background", "Camera", "Lens", "Light", "Color", "Effects", "Finish"]) {
        bodies[name] = <section>{groupBody(name)}</section>
    }
    // your own overlays: light leaks, dust, film burns, grain, any picture or video over the whole frame
    const overlayFile: HTMLInputElement = (
        <input type="file" accept={MediaTypes} onchange={async () => {
            const chosen = overlayFile.files?.[0]
            overlayFile.value = ""
            if (chosen !== undefined) {await studio.addEffectOverlay(chosen)}
        }}/>
    )
    bodies.Effects.prepend(
        <div className="effect-overlay">
            <label className="file"><Icon name="upload" size={16}/>Add your own overlay{overlayFile}</label>
            <p className="hint">A picture or video over the whole frame, such as a light leak, dust or film burn. Black parts disappear. It becomes a layer you can adjust in Layers.</p>
        </div>
    )
    // your own saved looks live with the last step of the look, nothing ready-made
    bodies.Finish.append(
        <h3 className="sub">Saved looks</h3>,
        savedLooks,
        <div className="look-actions">
            <button onclick={() => looks.add(params.values, studio.thumbnail())}>Save current look</button>
            <button className="quiet" onclick={() => Studio.download(looks.toFile(), "shotmesh-looks.json")}>Export</button>
            <label className="file quiet">Import{importLooks}</label>
        </div>
    )
    // the old sections still carry their own headings, the inspector has one title for all
    Object.values(bodies).forEach(body => body.querySelector(":scope > h2")?.remove())

    const title: HTMLElement = <h2 className="inspector-title"/>
    const about: HTMLElement = <p className="inspector-about"/>
    const count: HTMLElement = <span className="chip"/>
    // back to neutral for this panel's settings; keys stay, Ctrl + Z undoes it
    const reset: HTMLButtonElement = (
        <button className="quiet reset" title="Set this panel back to its neutral values. Keys stay, Ctrl + Z undoes it" onclick={() => {
            const panel = Panels.find(entry => entry.name === current)
            if (panel === undefined) {return}
            const values: Partial<Values> = {}
            const keys = (panel.channels as ReadonlyArray<NumberKey>).filter(key => !Locks.has(key))
            for (const key of keys) {(values as Record<string, number>)[key] = Defaults[key]}
            params.update(values)
            const kept = panel.channels.length - keys.length
            studio.showMessage(`${panel.name} reset${kept > 0 ? `, ${kept} locked setting${kept === 1 ? "" : "s"} kept` : ""}.`)
        }}>Reset</button>
    )
    // a new direction to start from: values around neutral, never the extremes, locked settings stay
    const randomise: HTMLButtonElement = (
        <button className="quiet icon-only randomise" aria-label="Randomise" title="Randomise this panel around its neutral values. Locked settings stay, Ctrl + Z undoes it"
                onclick={() => {
                    const panel = Panels.find(entry => entry.name === current)
                    if (panel === undefined) {return}
                    const values: Partial<Values> = {}
                    for (const key of panel.channels as ReadonlyArray<NumberKey>) {
                        if (Locks.has(key) || key === "tspeed" || key === "vol" || Stylised.has(key)) {continue}
                        const def = SliderGroups.flatMap(({sliders}) => sliders).find(entry => entry.key === key)
                        if (def === undefined) {continue}
                        const span = def.max - def.min
                        const hue = key === "lhue" || key === "rimhue" || key === "hue"
                        const value = hue ? def.min + Math.random() * span : Defaults[key] + (Math.random() - 0.5) * span * 0.4
                        ;(values as Record<string, number>)[key] = Math.max(def.min, Math.min(def.max, value))
                    }
                    params.update(values)
                    studio.showMessage(`${panel.name} randomised. Ctrl + Z goes back.`)
                }}><Icon name="shuffle" size={15}/></button>
    )
    const scroll: HTMLElement = <div className="scroll"/>
    const inspector: HTMLElement = (
        <aside className="inspector" aria-label="Inspector">
            <header>
                <div className="inspector-head">{title}{count}{randomise}{reset}</div>
                {about}
            </header>
            {scroll}
        </aside>
    )
    const railButtons = Panels.map(panel => {
        const dot: HTMLElement = <span className="dot"/>
        const button: HTMLButtonElement = (
            <button className="rail-button" title={panel.name} aria-label={panel.name} onclick={() => select(panel.name)}>
                <Icon name={panel.icon}/>{dot}<span className="rail-label">{panel.name}</span>
            </button>
        )
        return {panel, button, dot}
    })
    const RailStorage = "guimeshRailOpen"
    const setRailOpen = (open: boolean) => {
        document.body.classList.toggle("rail-open", open)
        expand.setAttribute("aria-label", open ? "Collapse the sidebar" : "Expand the sidebar")
        expand.title = open ? "Collapse the sidebar" : "Expand the sidebar"
        expand.querySelector(".rail-label")!.textContent = open ? "Collapse" : "Expand"
        try {localStorage.setItem(RailStorage, open ? "1" : "0")} catch (_) {/* optional */}
    }
    const expand: HTMLButtonElement = (
        <button className="rail-button rail-expand" onclick={() => setRailOpen(!document.body.classList.contains("rail-open"))}>
            <Icon name="sidebar"/><span className="rail-label">Collapse</span>
        </button>
    )
    const rail: HTMLElement = (
        <nav className="rail" aria-label="Panels">
            {railButtons.flatMap(({panel, button}, index) => index === 0 || Panels[index - 1].group !== panel.group
                ? [<span className={index === 0 ? "rail-caption first" : "rail-caption"}>{panel.group}</span>, button] : [button])}
            <span className="rail-gap"/>
            {expand}
        </nav>
    )
    Workspace.register("rail", {
        get: () => ({open: document.body.classList.contains("rail-open")}),
        set: state => setRailOpen(state.open === true)
    })
    let railOpen = false
    try {railOpen = localStorage.getItem(RailStorage) === "1"} catch (_) {/* optional */}
    setRailOpen(railOpen)

    let current = ""
    const select = (name: string) => {
        const panel = Panels.find(entry => entry.name === name) ?? Panels[0]
        current = panel.name
        Html.empty(scroll)
        scroll.append(bodies[panel.name])
        scroll.scrollTop = 0
        title.textContent = panel.name
        reset.hidden = panel.channels.length === 0
        // layers and motion have their own controls, picking random positions or speeds helps nobody
        randomise.hidden = panel.channels.length === 0 || ["Layers", "Motion", "Audio"].includes(panel.name)
        about.textContent = panel.about
        railButtons.forEach(({panel: entry, button}) => {
            setOn(button, entry.name === panel.name)
            button.setAttribute("aria-current", String(entry.name === panel.name))
        })
        updateCounts()
        try {localStorage.setItem(PanelStorage, panel.name)} catch (_) {/* optional */}
    }
    const updateCounts = () => {
        railButtons.forEach(({panel, dot}) => {
            const animated = panel.channels.filter(channel => studio.animation.isAnimated(channel as never)).length
            dot.classList.toggle("on", animated > 0)
            if (panel.name === current) {
                count.textContent = animated > 0 ? `${animated} animated` : ""
            }
        })
    }
    lifecycle.own(studio.animation.subscribeChanges(updateCounts))
    let stored = "Picture"
    try {stored = localStorage.getItem(PanelStorage) ?? "Picture"} catch (_) {/* optional */}
    select(stored)

    // a double-click in the timeline opens the panel of that setting and points at it
    const point = (element: Element | null) => {
        if (element === null) {return}
        element.scrollIntoView({block: "center"})
        element.classList.remove("revealed")
        void (element as HTMLElement).offsetWidth
        element.classList.add("revealed")
        setTimeout(() => element.classList.remove("revealed"), 1400)
        ;(element.querySelector("input, .pad-area, button.layer-name") as HTMLElement | null)?.focus({preventScroll: true})
    }
    lifecycle.own(Reveal.subscribe(target => {
        if (target.kind === "panel") {
            select(target.name)
            return
        }
        const layer = target.kind === "layer" ? target.index
            : /^o[1-8]/.test(target.channel) ? Number(target.channel[1]) - 1 : -1
        if (layer >= 0) {
            select("Layers")
            studio.selectOverlay(layer)
            requestAnimationFrame(() => point(target.kind === "channel"
                ? scroll.querySelector(`[data-key="${target.channel}"], [data-key2="${target.channel}"]`) ?? scroll.querySelector(`[data-layer="${layer}"]`)
                : scroll.querySelector(`[data-layer="${layer}"]`)))
            return
        }
        if (target.kind !== "channel") {return}
        const channel = target.channel
        const panel = Panels.find(entry => (entry.channels as ReadonlyArray<string>).includes(channel))
            ?? Panels.find(entry => bodies[entry.name]?.querySelector(`[data-key="${channel}"], [data-key2="${channel}"]`) !== null)
        if (panel === undefined) {return}
        select(panel.name)
        requestAnimationFrame(() => point(scroll.querySelector(`[data-key="${channel}"], [data-key2="${channel}"]`)))
    }))
    Actions.add(
        ...Panels.map((panel, index) => ({
            id: `panel-${panel.name}`, label: `Show ${panel.name}`, group: "Panels", keywords: panel.about.toLowerCase(),
            shortcut: index < 9 ? `Alt ${index + 1}` : undefined, run: () => select(panel.name)
        })),

        {id: "open", label: "Open image or video…", group: "Picture", shortcut: "Ctrl O", run: () => file.click()},
        {id: "background", label: "Open background…", group: "Background", run: () => backgroundFile.click()},
        {id: "capture", label: "Capture an app window", group: "Picture", run: () => studio.captureScreen()},
        {id: "record", label: "Record an app window", group: "Picture", run: () => studio.toggleRecording()},
        {id: "save-look", label: "Save current look", group: "Looks", run: () => looks.add(params.values, studio.thumbnail())},
        {id: "fill", label: "Toggle “Always fill the frame”", group: "Camera", run: () => params.update({fill: !params.values.fill})}
    )
    return {rail, inspector, select, panels: Panels.map(({name}) => name)}
}
