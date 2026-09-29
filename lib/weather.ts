// Open-Meteo: free, no API key. Failures are reported as failures -- never
// replaced with made-up weather.

const WMO: Record<number, string> = {
  0: "clear sky", 1: "mainly clear", 2: "partly cloudy", 3: "overcast",
  45: "fog", 48: "freezing fog",
  51: "light drizzle", 53: "drizzle", 55: "heavy drizzle",
  61: "light rain", 63: "rain", 65: "heavy rain",
  71: "light snow", 73: "snow", 75: "heavy snow",
  80: "light showers", 81: "showers", 82: "violent showers",
  95: "thunderstorm", 96: "thunderstorm with hail", 99: "severe thunderstorm with hail",
}

export interface WeatherReport {
  location: string
  /** From the geocoder, when known: lets callers tell a city from a same-named hamlet. */
  population?: number
  current: { temperatureC: number; feelsLikeC: number; humidity: number; windKmh: number; conditions: string }
  daily: { date: string; minC: number; maxC: number; rainChance: number | null; conditions: string }[]
}

export async function getWeather(city: string, days = 3, fetchImpl: typeof fetch = fetch): Promise<WeatherReport> {
  const geoRes = await fetchImpl(
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1`,
    { signal: AbortSignal.timeout(8000) },
  )
  if (!geoRes.ok) throw new Error(`Geocoding failed (${geoRes.status})`)
  const geo = await geoRes.json()
  const place = geo.results?.[0]
  if (!place) throw new Error(`Couldn't find a place called "${city}"`)

  const params = new URLSearchParams({
    latitude: String(place.latitude),
    longitude: String(place.longitude),
    current: "temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m",
    daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
    timezone: "auto",
    forecast_days: String(Math.min(Math.max(days, 1), 7)),
  })
  const res = await fetchImpl(`https://api.open-meteo.com/v1/forecast?${params}`, { signal: AbortSignal.timeout(8000) })
  if (!res.ok) throw new Error(`Forecast failed (${res.status})`)
  const data = await res.json()

  const describe = (code: number) => WMO[code] ?? "unknown conditions"
  return {
    location: [place.name, place.admin1, place.country].filter(Boolean).join(", "),
    population: typeof place.population === "number" ? place.population : undefined,
    current: {
      temperatureC: Math.round(data.current.temperature_2m),
      feelsLikeC: Math.round(data.current.apparent_temperature),
      humidity: data.current.relative_humidity_2m,
      windKmh: Math.round(data.current.wind_speed_10m),
      conditions: describe(data.current.weather_code),
    },
    daily: data.daily.time.map((date: string, i: number) => ({
      date,
      minC: Math.round(data.daily.temperature_2m_min[i]),
      maxC: Math.round(data.daily.temperature_2m_max[i]),
      rainChance: data.daily.precipitation_probability_max?.[i] ?? null,
      conditions: describe(data.daily.weather_code[i]),
    })),
  }
}

/**
 * One plain line per day for the model. Small models misread nested numeric
 * JSON (e.g. calling 85% rain "dry"); pre-written lines are harder to get
 * wrong and cost fewer tokens.
 */
export function summarizeWeather(report: WeatherReport): { location: string; now: string; days: string[] } {
  const c = report.current
  return {
    location: report.location,
    now: `${c.temperatureC}°C (feels ${c.feelsLikeC}°C), ${c.conditions}, humidity ${c.humidity}%, wind ${c.windKmh} km/h`,
    days: report.daily.map((d) => {
      const day = new Date(`${d.date}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })
      const rain = d.rainChance === null ? "" : `, ${d.rainChance}% chance of rain`
      return `${day}: ${d.conditions}, ${d.minC}-${d.maxC}°C${rain}`
    }),
  }
}
