import { type Rgba } from "./settings.ts";

export interface Control {
    element: HTMLElement;
    refresh(): void;
}

let overlayScaleX = 1;
let overlayScaleY = 1;
let overlayRoot: HTMLElement = document.body;

export function setOverlayRoot(root: HTMLElement, scaleX: number, scaleY: number): void {
    overlayRoot = root;
    overlayScaleX = scaleX;
    overlayScaleY = scaleY;
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);

    if (className) {
        node.className = className;
    }

    if (text) {
        node.textContent = text;
    }

    return node;
}

export function separator(): HTMLElement {
    return element("div", "separator");
}

export function sectionTitle(text: string, tag = ""): HTMLElement {
    const title = element("div", "section-title", text);

    if (tag) {
        title.appendChild(element("span", "settings-tag", tag));
    }

    return title;
}

function trackPointer(target: HTMLElement, onMove: (ratioX: number, ratioY: number) => void, onEnd?: () => void): void {
    const update = (event: PointerEvent) => {
        const rect = target.getBoundingClientRect();
        const ratioX = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
        const ratioY = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));

        onMove(ratioX, ratioY);
    };

    target.addEventListener("pointerdown", (event) => {
        if (event.button !== 0) {
            return;
        }

        event.preventDefault();
        target.setPointerCapture(event.pointerId);
        target.classList.add("dragging");
        update(event);

        const move = (moveEvent: PointerEvent) => update(moveEvent);

        const up = () => {
            target.classList.remove("dragging");
            target.removeEventListener("pointermove", move);
            target.removeEventListener("pointerup", up);
            target.removeEventListener("pointercancel", up);
            onEnd?.();
        };

        target.addEventListener("pointermove", move);
        target.addEventListener("pointerup", up);
        target.addEventListener("pointercancel", up);
    });
}

let openDropdown: HTMLElement | null = null;

document.addEventListener("pointerdown", (event) => {
    if (openDropdown && !openDropdown.contains(event.target as Node)) {
        openDropdown.classList.remove("open");
        openDropdown = null;
    }
});

document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && openDropdown) {
        openDropdown.classList.remove("open");
        openDropdown = null;
    }
});

export function dropdown<T>(options: [T, string][], get: () => T, set: (value: T) => void): Control {
    const root = element("div", "dropdown");
    const label = element("span", "dropdown__label");
    const menu = element("div", "dropdown__menu");
    const optionElements: HTMLElement[] = [];

    root.tabIndex = 0;
    root.append(label, menu);

    for (const [value, text] of options) {
        const option = element("div", "dropdown__option", text);

        option.addEventListener("click", (event) => {
            event.stopPropagation();
            root.classList.remove("open");
            openDropdown = null;
            set(value);
            refresh();
        });

        optionElements.push(option);
        menu.appendChild(option);
    }

    const placeMenu = () => {
        menu.style.top = "";

        const rootRect = root.getBoundingClientRect();
        const scale = rootRect.height / root.offsetHeight || 1;
        const menuHeight = menu.offsetHeight * scale;
        const overflow = rootRect.top + menuHeight - (window.innerHeight - 8);

        if (overflow > 0) {
            menu.style.top = -Math.min(overflow, rootRect.top - 8) / scale + "px";
        }
    };

    root.addEventListener("click", () => {
        const opening = !root.classList.contains("open");

        openDropdown?.classList.remove("open");

        if (opening) {
            placeMenu();
        }

        root.classList.toggle("open", opening);
        openDropdown = opening ? root : null;
    });

    root.addEventListener("keydown", (event) => {
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") {
            return;
        }

        event.preventDefault();

        const current = options.findIndex(([value]) => value === get());
        const next = Math.min(options.length - 1, Math.max(0, current + (event.key === "ArrowDown" ? 1 : -1)));

        set(options[next][0]);
        refresh();
    });

    function refresh(): void {
        const current = get();
        const idx = options.findIndex(([value]) => value === current);

        label.textContent = idx >= 0 ? options[idx][1].split(" - ")[0] : String(current);

        optionElements.forEach((option, i) => {
            option.classList.toggle("selected", i === idx);
        });
    }

    refresh();

    return { element: root, refresh };
}

export function dropdownRow<T>(title: string, options: [T, string][], get: () => T, set: (value: T) => void): Control {
    const row = element("div", "row");
    const control = dropdown(options, get, set);

    row.append(element("span", "row__title row__title--half", title), control.element);

    return { element: row, refresh: control.refresh };
}

export interface SliderOptions {
    title: string;
    min: number;
    max: number;
    step: number;
    precision: number;
    hardMin?: number;
    hardMax?: number;
    get(): number;
    set(value: number): void;
}

export function sliderRow(options: SliderOptions): Control {
    const row = element("div", "row");
    const title = element("span", "row__title", options.title);
    const slider = element("div", "slider");
    const track = element("div", "slider__track");
    const progress = element("div", "slider__progress");
    const thumb = element("div", "slider__thumb");
    const entry = element("input", "value-entry");

    const hardMin = options.hardMin ?? options.min;
    const hardMax = options.hardMax ?? options.max;

    track.appendChild(progress);
    slider.append(track, thumb);
    entry.spellcheck = false;
    entry.inputMode = "decimal";
    row.append(title, slider, entry);

    const quantize = (value: number): number => {
        const stepped = Math.round(value / options.step) * options.step;

        return Number(stepped.toFixed(options.precision));
    };

    trackPointer(slider, (ratioX) => {
        options.set(quantize(options.min + ratioX * (options.max - options.min)));
        refresh();
    });

    const commit = () => {
        const parsed = Number(entry.value.replace(",", "."));

        if (!Number.isNaN(parsed)) {
            options.set(quantize(Math.min(hardMax, Math.max(hardMin, parsed))));
        }

        refresh();
    };

    entry.addEventListener("change", commit);

    entry.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
            entry.blur();
        }
    });

    function refresh(): void {
        const value = options.get();
        const ratio = Math.min(1, Math.max(0, (value - options.min) / (options.max - options.min)));

        progress.style.width = ratio * 100 + "%";
        thumb.style.left = ratio * 100 + "%";

        if (document.activeElement !== entry) {
            entry.value = value.toFixed(options.precision);
        }
    }

    refresh();

    return { element: row, refresh };
}

function rgbaCss(color: Rgba, withAlpha: boolean): string {
    return "rgba(" + color.r + ", " + color.g + ", " + color.b + ", " + (withAlpha ? color.a / 255 : 1) + ")";
}

export function colorRow(title: string, get: () => Rgba, set: (color: Rgba) => void): Control {
    const row = element("div", "row");
    const button = element("button", "color-btn");
    const swatch = element("div", "color-btn__color");

    button.appendChild(swatch);
    row.append(element("span", "row__title row__title--half", title), button);

    button.addEventListener("click", () => {
        openColorPicker(button, get(), (color) => {
            set(color);
            refresh();
        });
    });

    function refresh(): void {
        swatch.style.backgroundColor = rgbaCss(get(), false);
    }

    refresh();

    return { element: row, refresh };
}

interface Hsv {
    hue: number;
    saturation: number;
    value: number;
}

function rgbToHsv(color: Rgba): Hsv {
    const red = color.r / 255;
    const green = color.g / 255;
    const blue = color.b / 255;
    const max = Math.max(red, green, blue);
    const min = Math.min(red, green, blue);
    const delta = max - min;

    let hue = 0;

    if (delta > 0) {
        if (max === red) {
            hue = ((green - blue) / delta + 6) % 6;
        } else if (max === green) {
            hue = (blue - red) / delta + 2;
        } else {
            hue = (red - green) / delta + 4;
        }
    }

    return { hue: hue / 6, saturation: max > 0 ? delta / max : 0, value: max };
}

function hsvToRgb(hsv: Hsv, alpha: number): Rgba {
    const sector = (hsv.hue * 6) % 6;
    const chroma = hsv.value * hsv.saturation;
    const second = chroma * (1 - Math.abs((sector % 2) - 1));
    const base = hsv.value - chroma;

    let red = 0;
    let green = 0;
    let blue = 0;

    if (sector < 1) {
        [red, green, blue] = [chroma, second, 0];
    } else if (sector < 2) {
        [red, green, blue] = [second, chroma, 0];
    } else if (sector < 3) {
        [red, green, blue] = [0, chroma, second];
    } else if (sector < 4) {
        [red, green, blue] = [0, second, chroma];
    } else if (sector < 5) {
        [red, green, blue] = [second, 0, chroma];
    } else {
        [red, green, blue] = [chroma, 0, second];
    }

    return {
        r: Math.round((red + base) * 255),
        g: Math.round((green + base) * 255),
        b: Math.round((blue + base) * 255),
        a: alpha,
    };
}

function toHex(color: Rgba): string {
    return "#" + [color.r, color.g, color.b].map((channel) => channel.toString(16).padStart(2, "0")).join("").toUpperCase();
}

let closeOpenPicker: (() => void) | null = null;

export function openColorPicker(anchor: HTMLElement, initial: Rgba, apply: (color: Rgba) => void): void {
    closeOpenPicker?.();

    let hsv = rgbToHsv(initial);
    let alpha = initial.a;
    let current: Rgba = { ...initial };

    const menu = element("div", "context-menu");
    const picker = element("div", "color-picker");
    const hueSat = element("div", "color-picker__hue-sat");
    const saturationValue = element("div", "color-picker__sv");
    const svCursor = element("div", "color-picker__sv-cursor");
    const hueBar = element("div", "color-picker__hue");
    const hueThumb = element("div", "color-picker__bar-thumb");
    const alphaBar = element("div", "color-picker__alpha");
    const alphaFill = element("div", "color-picker__alpha-fill");
    const alphaThumb = element("div", "color-picker__bar-thumb");
    const values = element("div", "color-picker__values");
    const newBox = element("div");
    const currentBox = element("div");

    saturationValue.appendChild(svCursor);
    hueBar.appendChild(hueThumb);
    alphaBar.append(alphaFill, alphaThumb);
    hueSat.append(saturationValue, hueBar, alphaBar);

    const boxContainer = (label: string, box: HTMLElement, labelFirst: boolean): HTMLElement => {
        const container = element("div", "color-picker__box-container");
        const frame = element("div", "color-picker__box");

        frame.appendChild(box);

        if (labelFirst) {
            container.append(element("span", "", label), frame);
        } else {
            container.append(frame, element("span", "", label));
        }

        return container;
    };

    const currentContainer = boxContainer("Current", currentBox, false);

    currentContainer.style.marginBottom = "16px";
    values.append(boxContainer("New", newBox, true), currentContainer);
    currentBox.style.backgroundColor = rgbaCss(initial, true);

    const entries: Record<"r" | "g" | "b" | "hex" | "a", HTMLInputElement> = {
        r: element("input"),
        g: element("input"),
        b: element("input"),
        hex: element("input"),
        a: element("input"),
    };

    for (const [key, label] of [["r", "R"], ["g", "G"], ["b", "B"], ["hex", "# "], ["a", "A "]] as const) {
        const row = element("div", "color-picker__value-row");

        entries[key].spellcheck = false;
        row.append(element("span", "", label), entries[key]);
        values.appendChild(row);

        entries[key].addEventListener("change", () => {
            if (key === "hex") {
                const match = /^#?([0-9a-f]{6})$/i.exec(entries.hex.value.trim());

                if (match) {
                    const packed = parseInt(match[1], 16);

                    hsv = rgbToHsv({ r: packed >> 16, g: (packed >> 8) & 255, b: packed & 255, a: alpha });
                }
            } else {
                const parsed = Math.min(255, Math.max(0, Math.trunc(Number(entries[key].value)) || 0));

                if (key === "a") {
                    alpha = parsed;
                } else {
                    hsv = rgbToHsv({ ...current, [key]: parsed });
                }
            }

            update(true);
        });
    }

    picker.append(hueSat, values);

    const buttonBar = element("div", "context-menu__btn-bar");
    const cancelButton = element("button", "navbar__btn");
    const acceptButton = element("button", "navbar__btn");

    cancelButton.appendChild(element("span", "", "Cancel"));
    acceptButton.appendChild(element("span", "", "Accept"));
    buttonBar.append(cancelButton, acceptButton);
    menu.append(picker, buttonBar);
    overlayRoot.appendChild(menu);

    const anchorRect = anchor.getBoundingClientRect();
    const menuRect = menu.getBoundingClientRect();
    const left = Math.max(8, Math.min(window.innerWidth - menuRect.width - 8, anchorRect.right - menuRect.width));
    const top = Math.max(8, Math.min(window.innerHeight - menuRect.height - 8, anchorRect.bottom + 4));

    menu.style.left = left / overlayScaleX + "px";
    menu.style.top = top / overlayScaleY + "px";

    function update(push: boolean): void {
        current = hsvToRgb(hsv, alpha);

        const pureHue = hsvToRgb({ hue: hsv.hue, saturation: 1, value: 1 }, 255);

        saturationValue.style.background =
            "linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, " + rgbaCss(pureHue, false) + ")";

        svCursor.style.left = hsv.saturation * 100 + "%";
        svCursor.style.top = (1 - hsv.value) * 100 + "%";
        hueThumb.style.left = hsv.hue * 100 + "%";
        alphaThumb.style.left = (alpha / 255) * 100 + "%";
        alphaFill.style.background = "linear-gradient(to right, transparent, " + rgbaCss(current, false) + ")";
        newBox.style.backgroundColor = rgbaCss(current, true);

        for (const key of ["r", "g", "b", "a"] as const) {
            if (document.activeElement !== entries[key]) {
                entries[key].value = String(current[key]);
            }
        }

        if (document.activeElement !== entries.hex) {
            entries.hex.value = toHex(current);
        }

        if (push) {
            apply({ ...current });
        }
    }

    trackPointer(saturationValue, (ratioX, ratioY) => {
        hsv = { ...hsv, saturation: ratioX, value: 1 - ratioY };
        update(true);
    });

    trackPointer(hueBar, (ratioX) => {
        hsv = { ...hsv, hue: Math.min(0.9999, ratioX) };
        update(true);
    });

    trackPointer(alphaBar, (ratioX) => {
        alpha = Math.round(ratioX * 255);
        update(true);
    });

    const close = () => {
        menu.remove();
        document.removeEventListener("pointerdown", outside, true);
        document.removeEventListener("keydown", escape);
        closeOpenPicker = null;
    };

    const cancel = () => {
        apply({ ...initial });
        close();
    };

    const outside = (event: PointerEvent) => {
        if (!menu.contains(event.target as Node) && !anchor.contains(event.target as Node)) {
            close();
        }
    };

    const escape = (event: KeyboardEvent) => {
        if (event.key === "Escape") {
            cancel();
        }
    };

    cancelButton.addEventListener("click", cancel);
    acceptButton.addEventListener("click", close);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape);
    closeOpenPicker = close;
    update(false);
}

export interface PopupButton {
    text: string;
    onClick(): void;
}

export function openPopup(title: string, body: HTMLElement[], buttons: PopupButton[]): () => void {
    const dim = element("div", "popup-dim");
    const panel = element("div", "popup");
    const buttonRow = element("div", "popup__buttons");

    const close = () => {
        dim.remove();
        document.removeEventListener("keydown", escape);
    };

    const escape = (event: KeyboardEvent) => {
        if (event.key === "Escape") {
            close();
        }
    };

    for (const button of buttons) {
        const node = element("button", "popup-btn");

        node.appendChild(element("span", "", button.text));
        node.addEventListener("click", button.onClick);
        buttonRow.appendChild(node);
    }

    panel.append(element("div", "popup__title", title), ...body, buttonRow);
    dim.appendChild(panel);

    dim.addEventListener("pointerdown", (event) => {
        if (event.target === dim) {
            close();
        }
    });

    document.addEventListener("keydown", escape);
    overlayRoot.appendChild(dim);

    return close;
}

export function thumbnailBox(canvas: HTMLCanvasElement | null, className: string, maxSize = Infinity): HTMLElement {
    const box = element("div", className);

    if (!canvas) {
        return box;
    }

    const width = canvas.width / devicePixelRatio;
    const height = canvas.height / devicePixelRatio;
    const fit = Math.min(1, maxSize / Math.max(width, height));

    canvas.style.width = "calc(" + width * fit + "px / var(--ui-scale))";
    canvas.style.height = "calc(" + height * fit + "px / var(--ui-scale))";
    box.appendChild(canvas);

    return box;
}

export { element };
