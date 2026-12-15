import { type CrosshairSettings } from "./settings.ts";
import { decodeShareCode } from "./sharecode.ts";
import { element, sectionTitle, thumbnailBox } from "./ui.ts";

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

interface MiniProfile {
    avatar: string | null;
    premier: number | null;
    faceit: number | null;
    mm: MapRank[];
    recentMatches: string[];
}

type RankEntry = { type?: string; dataSource?: string; skillLevel?: number };

type MapRank = { map: string; level: number };

const skill = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);

const readMm = (value: unknown) => {
    const map = (value as { map?: unknown })?.map;
    const level = skill((value as { level?: unknown })?.level);

    return typeof map === "string" && level !== null && level >= 1 && level <= 18 ? { map, level } : null;
};

//every ranked mm map
const mmRanks = (ranks: unknown[]) =>
    ranks
        .map((rank) => readMm(rank))
        .filter((rank): rank is MapRank => rank !== null)
        .sort((a, b) => b.level - a.level);

const rawMm = (ranks: RankEntry[]) =>
    ranks.filter((rank) => rank?.dataSource === "matchmaking" && rank.type !== "premier").map((rank) => ({ map: rank.type, level: rank.skillLevel }));

async function fetchMiniProfile(steamId: string): Promise<MiniProfile | null> {
    try {
        const response = await fetch(`${LEETIFY_BASE}/api/mini-profiles/${steamId}`);

        if (!response.ok) {
            return null;
        }

        const data = await response.json();
        const ranks: RankEntry[] = Array.isArray(data?.ranks) ? data.ranks : [];
        const findRank = (test: (rank: RankEntry) => boolean) => skill(ranks.find((rank) => rank && test(rank))?.skillLevel);
        const avatar = data?.avatar ?? data?.steamAvatarUrl;

        const matches = (Array.isArray(data?.recentMatches) ? data.recentMatches : [])
            .map((match: unknown) => (typeof match === "string" ? match : (match as { result?: unknown })?.result))
            .filter((result: unknown): result is string => result === "win" || result === "loss" || result === "tie")
            .slice(0, 5);

        return {
            avatar: typeof avatar === "string" && avatar.startsWith("https://avatars.steamstatic.com/") ? avatar : null,
            premier: "premier" in data ? skill(data.premier) : findRank((rank) => rank.type === "premier" && rank.dataSource === "matchmaking"),
            faceit: "faceit" in data ? skill(data.faceit) : findRank((rank) => rank.dataSource === "faceit"),
            mm: mmRanks(Array.isArray(data.mm) ? data.mm : data.mm ? [data.mm] : rawMm(ranks)),
            recentMatches: matches,
        };
    } catch {
        return null;
    }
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

const dayOf = (item: HistoryEntry): string | null => item.lastUsedAt?.slice(0, 10) ?? null;

const historyLabel = (history: HistoryEntry[], index: number): string => index === 0 ? "Current" : timeAgo(history[index].lastUsedAt);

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
    lookup(text: string, date?: string | null): Promise<boolean>;
}

export function buildSearch(
    container: HTMLElement,
    playersUrl: string,
    iconUrl: string,
    csgoHeight: () => number,
    thumbnail: (settings: CrosshairSettings) => HTMLCanvasElement | null,
    onLoad: (settings: CrosshairSettings, name: string, hash: string | null, csgo: boolean, date: string | null) => void,
): Search {
    const wrap = element("div", "player-search");
    const entryRow = element("div", "player-search__entry");
    const icon = element("img", "player-search__icon");
    const entry = element("input", "setting-search-textentry");
    const results = element("div", "player-search__results hidden");
    const status = element("div", "player-search__status");
    const playerTile = element("a", "nameplate hidden");
    const avatar = element("div", "nameplate__avatar");
    const avatarImage = element("img", "nameplate__avatar-image hidden");
    const playerText = element("div", "nameplate__text");
    const playerName = element("div", "nameplate__name");
    const playerStatus = element("div", "nameplate__status");
    const playerRanks = element("div", "nameplate__ranks hidden");
    const playerMatches = element("div", "nameplate__matches hidden");
    const historyBar = element("div", "crosshair-history hidden");

    let playerToken = 0;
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
    avatarImage.alt = "";
    avatarImage.addEventListener("load", () => avatarImage.classList.remove("hidden"));
    avatar.appendChild(avatarImage);
    playerText.append(playerName, playerStatus);
    playerTile.append(avatar, playerText, playerRanks, playerMatches);
    playerTile.title = "View on Leetify";
    playerTile.target = "_blank";
    playerTile.rel = "noopener noreferrer";
    wrap.append(entryRow, results, playerTile, historyBar, status);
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

    const setStatus = (text: string, error = false) => {
        status.textContent = text;
        status.classList.toggle("player-search__status--error", error);
    };

    const rankUrl = (name: string) => new URL(iconUrl.replace(/[^/]*$/, "ranks/" + name + ".svg"), document.baseURI).href;

    const premierEmblem = (rating: number) => {
        const tier = Math.min(6, Math.floor(rating / 5000));
        const emblem = element("div", "premier-rating" + (rating > 0 ? " premier-rating--tier-" + tier : " premier-rating--none"));
        const background = element("span", "premier-rating__bg");
        const value = element("span", "premier-rating__value");

        background.style.setProperty("--icon", "url(\"" + rankUrl(rating > 0 ? "premier_rating_bg" : "premier_rating_bg_none") + "\")");

        if (rating > 0) {
            const major = Math.floor(rating / 1000);
            const minor = String(rating % 1000).padStart(3, "0");

            value.append(element("span", "premier-rating__major", major > 0 ? major + "," : ""), element("span", "premier-rating__minor", major > 0 ? minor : String(rating)));
        }

        emblem.title = "Premier";
        emblem.append(background, value);

        return emblem;
    };

    const mapLabel = (map: string) => {
        const name = map.replace(/^(de|cs|ar)_/, "").replace(/_/g, " ");

        return name.charAt(0).toUpperCase() + name.slice(1);
    };

    const rankList = (ranks: MapRank[]) => {
        const list = element("div", "rank-list");

        list.appendChild(element("div", "rank-list__title", "MM ranks"));

        for (const rank of ranks) {
            const row = element("div", "rank-list__row");
            const image = element("img", "rank-list__emblem");

            image.src = rankUrl("skillgroup" + rank.level);
            image.alt = "";
            row.append(image, element("span", "rank-list__map", mapLabel(rank.map)));
            list.appendChild(row);
        }

        return list;
    };

    const mmEmblem = (ranks: MapRank[]) => {
        const image = element("img", "nameplate__skillgroup");
        const list = rankList(ranks);

        image.src = rankUrl("skillgroup" + ranks[0].level);
        image.alt = "MM ranks";
        image.addEventListener("pointerenter", () => showPreview(image, list));
        image.addEventListener("pointerleave", hidePreview);

        return image;
    };

    const faceitEmblem = (level: number) => {
        const image = element("img", "nameplate__faceit");

        image.src = rankUrl("faceit" + Math.max(1, Math.min(10, level)));
        image.alt = "FACEIT level " + level;
        image.title = "FACEIT level " + level;

        return image;
    };

    const showProfile = (profile: MiniProfile) => {
        const emblems: HTMLElement[] = [];

        if (profile.premier !== null) {
            emblems.push(premierEmblem(profile.premier));
        }

        if (profile.mm.length > 0) {
            emblems.push(mmEmblem(profile.mm));
        }

        if (profile.faceit !== null && profile.faceit > 0) {
            emblems.push(faceitEmblem(profile.faceit));
        }

        playerRanks.replaceChildren(...emblems);
        playerRanks.classList.toggle("hidden", emblems.length === 0);

        playerMatches.replaceChildren(
            ...profile.recentMatches.map((result) => {
                const pip = element("span", "nameplate__match nameplate__match--" + result, result === "win" ? "W" : result === "loss" ? "L" : "T");

                pip.title = result[0].toUpperCase() + result.slice(1);

                return pip;
            }),
        );

        playerMatches.classList.toggle("hidden", profile.recentMatches.length === 0);

        if (profile.avatar) {
            avatarImage.src = profile.avatar;
        }
    };

    const showPlayer = (name: string, steamId: string | null) => {
        const token = ++playerToken;

        playerName.textContent = name;
        avatarImage.classList.add("hidden");
        avatarImage.removeAttribute("src");
        playerRanks.classList.add("hidden");
        playerMatches.classList.add("hidden");
        playerTile.classList.remove("hidden");

        if (!steamId) {
            playerTile.removeAttribute("href");

            return;
        }

        playerTile.href = "https://leetify.com/app/profile/" + steamId;

        fetchMiniProfile(steamId).then((profile) => {
            if (profile && token === playerToken) {
                showProfile(profile);
            }
        });
    };

    const setPlayerStatus = (label: string, csgo: boolean) => {
        playerStatus.textContent = label + " crosshair" + (csgo ? ", converted from a CSGO code" : "");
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

        card.appendChild(thumbnailBox(image, "crosshair-card__image"));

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
        playerToken++;
        playerTile.classList.add("hidden");
        hidePreview();
        historyBar.replaceChildren();
        historyBar.classList.add("hidden");
    };

    const showHistory = (history: HistoryEntry[], name: string, hash: string, selected: number) => {
        const tabs: HTMLElement[] = [];

        const entries = history.flatMap((item, i) => {
            const decoded = decodeShareCode(item.code, csgoHeight());

            return decoded.ok ? [{
                ...decoded,
                current: i === 0,
                selected: i === selected,
                date: i === 0 ? null : dayOf(item),
                label: historyLabel(history, i),
                card: buildCard(thumbnail(decoded.settings), item.stats),
            }] : [];
        });

        for (const item of entries) {
            const tab = element("button", "crosshair-history__tab");

            tab.type = "button";
            tab.appendChild(element("span", "", item.label));
            tab.classList.toggle("selected", item.selected);
            tab.addEventListener("pointerenter", () => showPreview(tab, item.card));
            tab.addEventListener("pointerleave", hidePreview);

            tab.addEventListener("click", () => {
                tabs.forEach((other) => other.classList.toggle("selected", other === tab));
                onLoad(item.settings, name, item.current || item.date ? hash : null, item.csgo, item.date);
                setPlayerStatus(item.label, item.csgo);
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
        onLoad(decoded.settings, "", null, decoded.csgo, null);
        setStatus("Loaded crosshair code" + (decoded.csgo ? ", converted from a CSGO code" : ""));
    };

    const run = async (lookup: Lookup, hash = lookupHash(lookup), date: string | null = null) => {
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
            const dated = date ? history.findIndex((item, i) => i > 0 && dayOf(item) === date && decodeShareCode(item.code).ok) : -1;
            const index = Math.max(0, dated);
            const decoded = decodeShareCode(history[index].code, csgoHeight());

            if (!decoded.ok) {
                throw new Error(name + " still has the old pre fancy crosshair update code");
            }

            onLoad(decoded.settings, name, hash, decoded.csgo, index > 0 ? date : null);
            showHistory(history, name, hash, index);
            setStatus("");
            showPlayer(name, steamId);
            setPlayerStatus(historyLabel(history, index), decoded.csgo);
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
        lookup: async (text, date) => {
            await loadPlayers(playersUrl);

            const lookup = parseHashLookup(text);

            if (!lookup) {
                return false;
            }

            await run(lookup, text.trim(), date ?? null);

            return true;
        },
    };
}
