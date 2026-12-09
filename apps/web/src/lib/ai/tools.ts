import type { LLMClient, ToolCall, ToolDefinition } from "./llm";

/** Tools JARVIS can call while answering. Business facts still come from the owner's training. */

export const ESCALATE_TOOL: ToolDefinition = {
  name: "escalate_to_owner",
  description:
    "Alert the business owner that this customer needs a human. Use it ONLY when the person clearly wants to place or change an order, make a payment, complain, or explicitly asks to talk to a human/the owner, or asks a business-specific question you can't answer from the business information. Never use it for greetings, thanks, small talk, general questions, weather, web searches, or when you simply don't know something general.",
  parameters: {
    type: "object",
    properties: { reason: { type: "string", description: "One short line, e.g. 'Wants to order 2 bags'" } },
    required: ["reason"],
  },
};

export const WEATHER_TOOL: ToolDefinition = {
  name: "get_weather",
  description: "Current weather and the next 3 days' forecast for any city in the world.",
  parameters: {
    type: "object",
    properties: { city: { type: "string", description: "City name, optionally with country, e.g. 'Lahore' or 'Dubai, UAE'" } },
    required: ["city"],
  },
};

export const WEB_SEARCH_TOOL: ToolDefinition = {
  name: "web_search",
  description:
    "Search the internet (like Google) for anything current or that you're unsure about: news, prices, sports scores, people, events, facts after your training cutoff, or when the user explicitly asks you to search.",
  parameters: {
    type: "object",
    properties: { query: { type: "string", description: "A clear search query" } },
    required: ["query"],
  },
};

export function availableTools(llm: LLMClient): ToolDefinition[] {
  return [ESCALATE_TOOL, WEATHER_TOOL, ...(llm.searchWeb ? [WEB_SEARCH_TOOL] : [])];
}

// ---------- Weather (Open-Meteo: free, no API key) ----------

const WEATHER_CODES: Record<number, string> = {
  0: "clear sky", 1: "mainly clear", 2: "partly cloudy", 3: "overcast", 45: "fog", 48: "freezing fog",
  51: "light drizzle", 53: "drizzle", 55: "heavy drizzle", 56: "freezing drizzle", 57: "freezing drizzle",
  61: "light rain", 63: "rain", 65: "heavy rain", 66: "freezing rain", 67: "freezing rain",
  71: "light snow", 73: "snow", 75: "heavy snow", 77: "snow grains", 80: "light showers", 81: "showers",
  82: "violent showers", 85: "snow showers", 86: "heavy snow showers", 95: "thunderstorm",
  96: "thunderstorm with hail", 99: "thunderstorm with heavy hail",
};

export const describeWeatherCode = (code: number) => WEATHER_CODES[code] ?? "unknown conditions";

type FetchFn = typeof fetch;

export async function getWeather(city: string, fetchFn: FetchFn = fetch): Promise<string> {
  const name = city.split(",")[0].trim();
  if (!name) return "No city given.";
  const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=5&language=en&format=json`;
  const geo = (await (await fetchFn(geoUrl, { signal: AbortSignal.timeout(8000) })).json()) as {
    results?: { name: string; country?: string; admin1?: string; latitude: number; longitude: number; population?: number }[];
  };
  if (!geo.results?.length) return `Couldn't find a city called "${city}".`;
  // Prefer the country the user named, otherwise the most populous match.
  const hint = city.split(",")[1]?.trim().toLowerCase();
  const place =
    (hint && geo.results.find((r) => r.country?.toLowerCase().includes(hint))) ||
    [...geo.results].sort((a, b) => (b.population ?? 0) - (a.population ?? 0))[0];

  const params = new URLSearchParams({
    latitude: String(place.latitude),
    longitude: String(place.longitude),
    current: "temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m",
    daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
    timezone: "auto",
    forecast_days: "3",
  });
  const w = (await (await fetchFn(`https://api.open-meteo.com/v1/forecast?${params}`, { signal: AbortSignal.timeout(8000) })).json()) as {
    current: { temperature_2m: number; apparent_temperature: number; relative_humidity_2m: number; weather_code: number; wind_speed_10m: number; time: string };
    daily: { time: string[]; weather_code: number[]; temperature_2m_max: number[]; temperature_2m_min: number[]; precipitation_probability_max: (number | null)[] };
  };

  const label = [place.name, place.admin1, place.country].filter(Boolean).join(", ");
  const c = w.current;
  const lines = [
    `Weather for ${label} (local time ${c.time}):`,
    `Now: ${Math.round(c.temperature_2m)}°C (feels like ${Math.round(c.apparent_temperature)}°C), ${describeWeatherCode(c.weather_code)}, humidity ${c.relative_humidity_2m}%, wind ${Math.round(c.wind_speed_10m)} km/h.`,
    ...w.daily.time.map(
      (day, i) =>
        `${day}: ${describeWeatherCode(w.daily.weather_code[i])}, ${Math.round(w.daily.temperature_2m_min[i])}–${Math.round(w.daily.temperature_2m_max[i])}°C, rain chance ${w.daily.precipitation_probability_max[i] ?? 0}%.`,
    ),
    "Source: Open-Meteo",
  ];
  return lines.join("\n");
}

// ---------- Running tool calls ----------

export interface ToolContext {
  llm: LLMClient;
  fetchFn?: FetchFn;
  /** Called when the model escalates to the owner. */
  onEscalate: (reason: string) => void;
}

function parseArgs(raw: string): Record<string, unknown> {
  try {
    const value = JSON.parse(raw || "{}");
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}

/** Execute one tool call and return the text the model sees. Never throws. */
export async function runToolCall(call: ToolCall, ctx: ToolContext): Promise<string> {
  const args = parseArgs(call.arguments);
  try {
    switch (call.name) {
      case "escalate_to_owner": {
        const reason = String(args.reason ?? "Needs a human").slice(0, 200);
        ctx.onEscalate(reason);
        return "Done: the business owner has been alerted. Tell the customer, in your own words, that someone from the team will get back to them soon. Don't invent details.";
      }
      case "get_weather":
        return await getWeather(String(args.city ?? ""), ctx.fetchFn);
      case "web_search": {
        if (!ctx.llm.searchWeb) return "Web search is not available right now.";
        const query = String(args.query ?? "").trim();
        if (!query) return "No search query given.";
        return await ctx.llm.searchWeb(query.slice(0, 300));
      }
      default:
        return `Unknown tool "${call.name}".`;
    }
  } catch (err) {
    console.error(`[jarvis] tool ${call.name} failed`, err);
    return `The ${call.name} tool failed (${(err as Error).message}). Tell the user you couldn't fetch that right now.`;
  }
}
