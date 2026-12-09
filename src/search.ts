import { type CrosshairSettings } from "./settings.ts";
import { decodeShareCode } from "./sharecode.ts";
import { element, sectionTitle } from "./ui.ts";

type Player = [name: string, steamId: string, type: string];

interface Lookup {
    kind: "id" | "vanity-url" | "steam-vanity" | "code";
    value: string;
    title: string;
    detail: string;
}

const STEAM_ID64 = /^7656119\d{10}$/;
const HANDLE = /^[A-Za-z0-9_.-]{2,64}$/;
const STEAM_VANITY = /^[A-Za-z0-9_-]{2,32}$/;
const MAX_RESULTS = 8;

const LOCAL = import.meta.env.DEV || ["localhost", "127.0.0.1"].includes(location.hostname);
const LEETIFY_BASE: string = import.meta.env.VITE_LEETIFY_PROXY || (LOCAL ? "/leetify" : "https://cs2-crosshair-leetify.cs2xhair.workers.dev");

let players: Player[] = [];
let playersLoading: Promise<void> | null = null;

function loadPlayers(url: string): Promise<void> {
    playersLoading ??= fetch(url)
        .then((response) => response.json())
        .then((list: Player[]) => {
            players = list;
        })
        .catch(() => {
            players = [];
        });

    return playersLoading;
}

function relevance(name: string, query: string): number {
    if (name === query) {
        return 1000;
    }

    if (name.startsWith(query)) {
        return 500;
    }

    return 100 / (name.indexOf(query) + 1);
}

function matchPlayers(query: string): Lookup[] {
    const lowered = query.trim().toLowerCase();

    if (!lowered) {
        return [];
    }

    const seen = new Set<string>();

    return players
        .filter(([name]) => name.toLowerCase().includes(lowered))
        .map((player) => ({ player, score: relevance(player[0].toLowerCase(), lowered) }))
        .sort((a, b) => b.score - a.score)
        .filter(({ player: [, steamId] }) => {
            if (seen.has(steamId)) {
                return false;
            }

            seen.add(steamId);

            return true;
        })

        .slice(0, MAX_RESULTS)
        .map(({ player: [name, steamId, type] }) => ({ kind: "id", value: steamId, title: name, detail: type + " - " + steamId }));
}

function parseLookups(text: string): Lookup[] {
    const trimmed = text.trim();

    if (STEAM_ID64.test(trimmed)) {
        return [{ kind: "id", value: trimmed, title: trimmed, detail: "SteamID64 on Leetify" }];
    }

    const profileLink = /(?:steamcommunity\.com\/profiles|leetify\.com\/app\/profile)\/(7656119\d{10})/i.exec(trimmed);

    if (profileLink) {
        return [{ kind: "id", value: profileLink[1], title: profileLink[1], detail: "SteamID64 on Leetify" }];
    }

    const steamLink = /steamcommunity\.com\/id\/([A-Za-z0-9_-]{2,32})/i.exec(trimmed);

    if (steamLink) {
        return [{ kind: "steam-vanity", value: steamLink[1], title: steamLink[1], detail: "Steam custom URL" }];
    }

    const handleLink = /leetify\.com\/@([A-Za-z0-9_.-]+)/i.exec(trimmed);

    if (handleLink) {
        return [{ kind: "vanity-url", value: handleLink[1], title: "@" + handleLink[1], detail: "Leetify handle" }];
    }

    const lookups: Lookup[] = [];
    const handle = trimmed.replace(/^@/, "");

    if (HANDLE.test(handle)) {
        lookups.push({ kind: "vanity-url", value: handle, title: "@" + handle, detail: "Leetify handle" });
    }

    if (!trimmed.startsWith("@") && STEAM_VANITY.test(trimmed)) {
        lookups.push({ kind: "steam-vanity", value: trimmed, title: trimmed, detail: "Steam custom URL" });
    }

    return lookups;
}

function lookupHash(lookup: Lookup): string {
    if (lookup.kind === "steam-vanity") {
        return "id/" + lookup.value;
    }

    return lookup.kind === "id" ? lookup.value : "@" + lookup.value;
}

function parseHashLookup(text: string): Lookup | null {
    const trimmed = text.trim();
    const handle = /^@([A-Za-z0-9_.-]{1,64})$/.exec(trimmed);
    const steamVanity = /^id\/([A-Za-z0-9_-]{2,32})\/?$/.exec(trimmed);

    if (steamVanity) {
        return { kind: "steam-vanity", value: steamVanity[1], title: steamVanity[1], detail: "Steam custom URL" };
    }

    if (handle) {
        return { kind: "vanity-url", value: handle[1], title: "@" + handle[1], detail: "Leetify handle" };
    }

    const lowered = trimmed.toLowerCase();
    const player = players.find(([name]) => name.toLowerCase() === lowered);

    if (player) {
        return { kind: "id", value: player[1], title: player[0], detail: player[2] };
    }

    return parseLookups(trimmed)[0] ?? null;
}

//steam vanity to sid64
async function resolveSteamVanity(name: string): Promise<string | null> {
    let data;

    try {
        const response = await fetch(`https://playerdb.co/api/player/steam/${encodeURIComponent(name)}`);

        data = await response.json();
    } catch {
        throw new Error("steam timeout");
    }

    const meta = data?.data?.player?.meta;

    if (data?.code !== "player.found" || !STEAM_ID64.test(meta?.steam64id ?? "")) {
        return null;
    }

    const profileUrl: string = meta.profileurl ?? "";

    return profileUrl.toLowerCase().includes("/id/" + name.toLowerCase() + "/") ? meta.steam64id : null;
}

interface Stats {
    winRate?: number;
    wins?: number;
    losses?: number;
    leetifyRating?: number;
    headshotPercentage?: number;
    kdRatio?: number;
    adr?: number;
    sprayAccuracy?: number;
    crosshairPlacement?: number;
}

interface HistoryEntry {
    code: string;
    lastUsedAt: string | null;
    stats: Stats | null;
}

const percent = (value: number) => Math.round(value * 100) + "%";

const STAT_ROWS: [icon: string, label: string, format: (stats: Stats) => string | null][] = [
    ["winner_ribbon", "Matches", (stats) => (stats.wins ?? stats.losses) === undefined ? null : (stats.wins ?? 0) + (stats.losses ?? 0) + ""],
    ["trophy", "Win Rate", (stats) => stats.winRate === undefined ? null : percent(stats.winRate)],
    ["kill", "K/D", (stats) => stats.kdRatio?.toFixed(2) ?? null],
    ["health", "ADR", (stats) => stats.adr === undefined ? null : Math.round(stats.adr) + ""],
    ["elimination_headshot", "Headshot %", (stats) => stats.headshotPercentage === undefined ? null : percent(stats.headshotPercentage)],
    ["bullet", "Spray Accuracy", (stats) => stats.sprayAccuracy === undefined ? null : percent(stats.sprayAccuracy)],
    ["crosshair", "Crosshair Placement", (stats) => stats.crosshairPlacement === undefined ? null : stats.crosshairPlacement.toFixed(1) + "\u00b0"],
    ["stats", "Leetify Rating", (stats) => stats.leetifyRating === undefined ? null : (stats.leetifyRating >= 0 ? "+" : "") + (stats.leetifyRating * 100).toFixed(2)],
];

const DAY = 24 * 60 * 60 * 1000;

function timeAgo(date: string | null): string {
    const days = date ? Math.floor((Date.now() - Date.parse(date)) / DAY) : NaN;

    if (!Number.isFinite(days)) {
        return "Unknown";
    }

    const plural = (count: number, unit: string) => count + " " + unit + (count === 1 ? "" : "s") + " ago";

    if (days < 1) {
        return "Today";
    }

    if (days < 14) {
        return plural(days, "day");
    }

    if (days < 60) {
        return plural(Math.floor(days / 7), "week");
    }

    if (days < 365) {
        return plural(Math.floor(days / 30), "month");
    }

    return plural(Math.floor(days / 365), "year");
}

function readEntry(entry: unknown): HistoryEntry | null {
    const code = (entry as { shareCode?: unknown })?.shareCode;
    const lastUsedAt = (entry as { lastUsedAt?: unknown })?.lastUsedAt;
    const stats = (entry as { stats?: unknown })?.stats;

    if (typeof code !== "string" || !code) {
        return null;
    }

    return {
        code,
        lastUsedAt: typeof lastUsedAt === "string" ? lastUsedAt : null,
        stats: stats && typeof stats === "object" ? (stats as Stats) : null,
    };
}

async function fetchCrosshair(lookup: Lookup): Promise<{ name: string; steamId: string | null; history: HistoryEntry[] }> {
    if (!LEETIFY_BASE) {
        throw new Error("no cors proxy");
    }

    if (lookup.kind === "steam-vanity") {
        const steamId = await resolveSteamVanity(lookup.value);

        if (!steamId) {
            throw new Error("steam profile " + lookup.value + " not found");
        }

        lookup = { ...lookup, kind: "id", value: steamId };
    }

    const url = `${LEETIFY_BASE}/api/profile/${lookup.kind}/${encodeURIComponent(lookup.value)}/crosshair`;
    const response = await fetch(url);

    if ((response.headers.get("content-type") ?? "").includes("text/html")) {
        throw new Error("no leetify proxy here");
    }

    if (response.status === 404) {
        throw new Error("leetify profile for " + lookup.title + " not found");
    }

    if (!response.ok) {
        throw new Error("leetify timeout");
    }

    const data = await response.json();
    const current = readEntry(data?.current);

    if (!current) {
        throw new Error("no crosshair on Leetify for " + lookup.title);
    }

    const previous = (Array.isArray(data?.previous) ? data.previous : [])
        .map(readEntry)
        .filter((entry: HistoryEntry | null): entry is HistoryEntry => entry !== null);

    const steamId = typeof data.steam64Id === "string" && STEAM_ID64.test(data.steam64Id) ? data.steam64Id : null;

    return { name: data.username || lookup.title, steamId, history: [current, ...previous] };
}

export interface Search {
    lookup(text: string): Promise<boolean>;
}

export function buildSearch(
    container: HTMLElement,
    playersUrl: string,
    iconUrl: string,
    csgoHeight: () => number,
    thumbnail: (settings: CrosshairSettings) => HTMLCanvasElement | null,
    onLoad: (settings: CrosshairSettings, name: string, hash: string | null, csgo: boolean) => void,
): Search {
    const wrap = element("div", "player-search");
    const entryRow = element("div", "player-search__entry");
    const icon = element("img", "player-search__icon");
    const entry = element("input", "setting-search-textentry");
    const results = element("div", "player-search__results hidden");
    const status = element("div", "player-search__status");
    const historyBar = element("div", "crosshair-history hidden");
    const preview = element("div", "crosshair-history__preview hidden");

    let lookups: Lookup[] = [];
    let selected = -1;
    let busy = false;

    icon.src = iconUrl;
    icon.alt = "";
    entry.type = "search";
    entry.spellcheck = false;
    entry.autocomplete = "off";
    entry.placeholder = "Search a pro, SteamID64, Steam profile link, Leetify handle or code";

    entryRow.append(icon, entry);
    wrap.append(entryRow, results, historyBar, status);
    document.body.appendChild(preview);
    const attribution = element("a", "leetify-attribution");
    const badge = element("img");

    badge.src = iconUrl.replace(/[^/]*$/, "leetify-badge.png");
    badge.alt = "Data Provided by Leetify";
    badge.width = 270;
    badge.height = 115;
    attribution.appendChild(badge);
    attribution.href = "https://leetify.com/";
    attribution.target = "_blank";
    attribution.rel = "noopener noreferrer";
    document.body.appendChild(attribution);
    container.append(sectionTitle("Player Search"), wrap);

    const setStatus = (text: string, error = false, profile: { name: string; steamId: string | null } | null = null) => {
        const at = profile?.steamId ? text.indexOf(profile.name) : -1;

        status.classList.toggle("player-search__status--error", error);

        if (!profile?.steamId || at < 0) {
            status.textContent = text;

            return;
        }

        const link = element("a", "player-search__link", profile.name);

        link.href = "https://leetify.com/app/profile/" + profile.steamId;
        link.title = "View on Leetify";
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        status.replaceChildren(text.slice(0, at), link, text.slice(at + profile.name.length));
    };

    const close = () => {
        results.classList.add("hidden");
        selected = -1;
    };

    const highlight = () => {
        [...results.children].forEach((row, i) => row.classList.toggle("selected", i === selected));
    };

    const hidePreview = () => preview.classList.add("hidden");

    const statIcon = (name: string) => new URL(iconUrl.replace(/[^/]*$/, "stats/" + name + ".svg"), document.baseURI).href;

    const buildCard = (image: HTMLCanvasElement | null, stats: Stats | null) => {
        const card = element("div", "crosshair-card");
        const imageBox = element("div", "crosshair-card__image");

        if (image) {
            image.style.width = "calc(" + image.width / devicePixelRatio + "px / var(--ui-scale))";
            image.style.height = "calc(" + image.height / devicePixelRatio + "px / var(--ui-scale))";
            imageBox.appendChild(image);
        }

        card.appendChild(imageBox);

        const rows = stats ? STAT_ROWS.map(([icon, label, format]) => [icon, label, format(stats)] as const).filter(([, , value]) => value !== null) : [];

        if (rows.length === 0) {
            card.appendChild(element("div", "crosshair-card__empty", "No stats with this crosshair"));

            return card;
        }

        const grid = element("div", "crosshair-card__stats");

        for (const [icon, label, value] of rows) {
            const cell = element("div", "crosshair-card__stat");
            const glyph = element("span", "crosshair-card__icon");

            glyph.style.setProperty("--icon", "url(\"" + statIcon(icon) + "\")");
            cell.append(glyph, element("span", "crosshair-card__value", value!), element("span", "crosshair-card__label", label));
            grid.appendChild(cell);
        }

        card.appendChild(grid);

        return card;
    };

    const showPreview = (tab: HTMLElement, card: HTMLElement) => {
        preview.replaceChildren(card);
        preview.classList.remove("hidden");

        const tabRect = tab.getBoundingClientRect();
        const previewRect = preview.getBoundingClientRect();
        const left = Math.min(window.innerWidth - previewRect.width - 4, Math.max(4, tabRect.left + (tabRect.width - previewRect.width) / 2));

        preview.style.left = left + "px";
        preview.style.top = tabRect.bottom + 6 + "px";
    };

    const clearHistory = () => {
        hidePreview();
        historyBar.replaceChildren();
        historyBar.classList.add("hidden");
    };

    const showHistory = (history: HistoryEntry[], name: string, hash: string, steamId: string | null) => {
        const tabs: HTMLElement[] = [];

        const entries = history.flatMap((item, i) => {
            const decoded = decodeShareCode(item.code, csgoHeight());

            return decoded.ok ? [{ ...decoded, current: i === 0, label: i === 0 ? "Current" : timeAgo(item.lastUsedAt), card: buildCard(thumbnail(decoded.settings), item.stats) }] : [];
        });

        for (const item of entries) {
            const tab = element("button", "crosshair-history__tab");

            tab.type = "button";
            tab.appendChild(element("span", "", item.label));
            tab.classList.toggle("selected", item.current);
            tab.addEventListener("pointerenter", () => showPreview(tab, item.card));
            tab.addEventListener("pointerleave", hidePreview);

            tab.addEventListener("click", () => {
                tabs.forEach((other) => other.classList.toggle("selected", other === tab));
                onLoad(item.settings, name, item.current ? hash : null, item.csgo);
                setStatus("Loaded " + name + "'s " + (item.current ? "current" : item.label) + " crosshair" + (item.csgo ? ", converted from a CSGO code" : ""), false, { name, steamId });
            });

            tabs.push(tab);
        }

        historyBar.replaceChildren(...tabs);
        historyBar.classList.toggle("hidden", tabs.length < 2);
    };

    historyBar.addEventListener("wheel", (event) => {
        if (event.deltaY !== 0 && historyBar.scrollWidth > historyBar.clientWidth) {
            event.preventDefault();
            historyBar.scrollLeft += event.deltaY;
        }
    }, { passive: false });

    historyBar.addEventListener("scroll", hidePreview);

    const loadCode = (lookup: Lookup) => {
        const decoded = decodeShareCode(lookup.value, csgoHeight());

        close();

        if (!decoded.ok) {
            setStatus("Invalid or old crosshair code", true);

            return;
        }

        clearHistory();
        onLoad(decoded.settings, "", null, decoded.csgo);
        setStatus("Loaded crosshair code" + (decoded.csgo ? ", converted from a CSGO code" : ""));
    };

    const run = async (lookup: Lookup, hash = lookupHash(lookup)) => {
        if (busy) {
            return;
        }

        if (lookup.kind === "code") {
            loadCode(lookup);

            return;
        }

        busy = true;
        close();
        clearHistory();
        entry.value = lookup.title;
        setStatus("Looking up " + lookup.title + "...");

        try {
            const { name, steamId, history } = await fetchCrosshair(lookup);
            const decoded = decodeShareCode(history[0].code, csgoHeight());

            if (!decoded.ok) {
                throw new Error(name + " still has the old pre fancy crosshair update code");
            }

            onLoad(decoded.settings, name, hash, decoded.csgo);
            showHistory(history, name, hash, steamId);
            setStatus("Loaded " + name + "'s crosshair" + (decoded.csgo ? ", converted from a CSGO code" : ""), false, { name, steamId });
        } catch (error) {
            setStatus(error instanceof Error ? error.message : String(error), true);
        } finally {
            busy = false;
        }
    };

    const update = () => {
        const text = entry.value;
        const typed = text.trim().toLowerCase();

        lookups = decodeShareCode(text.trim()).ok
            ? [{ kind: "code", value: text.trim(), title: text.trim(), detail: "Crosshair code" }]
            : matchPlayers(text);

        const exactPlayer = lookups.some((lookup) => lookup.title.toLowerCase() === typed);

        if (!exactPlayer && lookups[0]?.kind !== "code") {
            lookups.push(...parseLookups(text));
        }

        results.replaceChildren(
            ...lookups.map((lookup, i) => {
                const row = element("button", "setting-search-result");

                row.type = "button";
                row.append(element("span", "setting-search-result__title", lookup.title), element("span", "setting-search-result__detail", lookup.detail));
                row.addEventListener("pointerenter", () => {
                    selected = i;
                    highlight();
                });

                row.addEventListener("click", () => run(lookup));

                return row;
            }),
        );

        selected = lookups.length > 0 ? 0 : -1;
        highlight();
        results.classList.toggle("hidden", lookups.length === 0);
    };

    entry.addEventListener("focus", () => {
        loadPlayers(playersUrl).then(() => {
            if (document.activeElement === entry) {
                update();
            }
        });
    });

    entry.addEventListener("input", update);

    entry.addEventListener("keydown", (event) => {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            selected = Math.min(lookups.length - 1, Math.max(0, selected + (event.key === "ArrowDown" ? 1 : -1)));
            highlight();
        } else if (event.key === "Enter") {
            event.preventDefault();

            const lookup = lookups[selected] ?? parseLookups(entry.value)[0];

            if (lookup) {
                run(lookup);
            }
        } else if (event.key === "Escape") {
            close();
            entry.blur();
        }
    });

    document.addEventListener("pointerdown", (event) => {
        if (!wrap.contains(event.target as Node)) {
            close();
        }
    });

    return {
        lookup: async (text) => {
            await loadPlayers(playersUrl);

            const lookup = parseHashLookup(text);

            if (!lookup) {
                return false;
            }

            await run(lookup, text.trim());

            return true;
        },
    };
}
