import { type CrosshairSettings } from "./settings.ts";
import { decodeShareCode } from "./sharecode.ts";
import { element, thumbnailBox } from "./ui.ts";

const STORAGE_KEY = "cs2-crosshair-saved";
const THUMBNAIL_SIZE = 48;

interface SavedCrosshair {
    name: string;
    code: string;
    saved: number;
}

export interface SavedOptions {
    currentCode: () => string;
    csgoHeight: () => number;
    thumbnail: (settings: CrosshairSettings) => HTMLCanvasElement | null;
    onLoad: (settings: CrosshairSettings, csgo: boolean) => void;
}

function readSaved(): SavedCrosshair[] {
    try {
        const list = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");

        return Array.isArray(list) ? list.filter((item) => typeof item?.name === "string" && typeof item?.code === "string") : [];
    } catch {
        return [];
    }
}

function writeSaved(list: SavedCrosshair[]): void {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
    } catch {}
}

function savedDate(time: number): string {
    return new Date(time).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

export function buildSaved(anchor: HTMLElement, options: SavedOptions): () => void {
    const panel = element("div", "saved-crosshairs");
    const form = element("form", "saved-crosshairs__form");
    const nameEntry = element("input", "code-field__entry saved-crosshairs__name") as HTMLInputElement;
    const saveButton = element("button", "xhair-ctrl-btn");
    const list = element("div", "saved-crosshairs__list");

    nameEntry.type = "text";
    nameEntry.spellcheck = false;
    nameEntry.autocomplete = "off";
    nameEntry.maxLength = 64;
    saveButton.type = "submit";
    saveButton.title = "Save the current crosshair under this name.";
    saveButton.appendChild(element("span", "", "Save"));
    form.append(nameEntry, saveButton);
    panel.append(form, list);
    anchor.appendChild(panel);

    const render = () => {
        const saved = readSaved();

        nameEntry.placeholder = "Crosshair " + (saved.length + 1);

        if (saved.length === 0) {
            list.replaceChildren(element("div", "saved-crosshairs__empty", "No saved crosshairs yet"));

            return;
        }

        list.replaceChildren(
            ...saved.map((item, i) => {
                const decoded = decodeShareCode(item.code, options.csgoHeight());
                const row = element("div", "setting-search-result saved-crosshair");
                const remove = element("button", "saved-crosshair__remove");

                remove.type = "button";
                remove.title = "Delete " + item.name;

                remove.addEventListener("click", (event) => {
                    event.stopPropagation();

                    const next = readSaved();

                    next.splice(i, 1);
                    writeSaved(next);
                    render();
                });

                row.title = item.code;

                row.append(
                    thumbnailBox(decoded.ok ? options.thumbnail(decoded.settings) : null, "saved-crosshair__thumb", THUMBNAIL_SIZE),
                    element("span", "setting-search-result__title saved-crosshair__name", item.name),
                    element("span", "setting-search-result__detail", savedDate(item.saved)),
                    remove,
                );

                row.addEventListener("pointerenter", () => row.classList.add("selected"));
                row.addEventListener("pointerleave", () => row.classList.remove("selected"));

                row.addEventListener("click", () => {
                    if (decoded.ok) {
                        options.onLoad(decoded.settings, decoded.csgo);
                    }
                });

                return row;
            }),
        );
    };

    form.addEventListener("submit", (event) => {
        event.preventDefault();

        const name = nameEntry.value.trim() || nameEntry.placeholder;
        const saved = readSaved().filter((item) => item.name !== name);

        saved.unshift({ name, code: options.currentCode(), saved: Date.now() });
        writeSaved(saved);
        nameEntry.value = "";
        render();
    });

    nameEntry.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
            nameEntry.blur();
        }
    });

    return render;
}
