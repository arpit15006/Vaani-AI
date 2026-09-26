import { describe, expect, it } from "vitest"
import { getWeather, summarizeWeather } from "./weather"

const geo = { results: [{ name: "Bengaluru", admin1: "Karnataka", country: "India", latitude: 12.97, longitude: 77.59 }] }
const forecast = {
  current: { temperature_2m: 20.4, apparent_temperature: 21.4, relative_humidity_2m: 91, weather_code: 3, wind_speed_10m: 14.9 },
  daily: {
    time: ["2026-09-26", "2026-09-27"],
    weather_code: [80, 0],
    temperature_2m_max: [27.3, 29.5],
    temperature_2m_min: [20.5, 18.7],
    precipitation_probability_max: [85, 5],
  },
}

const fakeFetch = (async (url: string) =>
  new Response(JSON.stringify(String(url).includes("geocoding") ? geo : forecast))) as unknown as typeof fetch

describe("weather", () => {
  it("summarises each day as one unambiguous line", async () => {
    const summary = summarizeWeather(await getWeather("Bengaluru", 2, fakeFetch))
    expect(summary).toEqual({
      location: "Bengaluru, Karnataka, India",
      now: "20°C (feels 21°C), overcast, humidity 91%, wind 15 km/h",
      days: ["Sat 26 Sept: light showers, 21-27°C, 85% chance of rain", "Sun 27 Sept: clear sky, 19-30°C, 5% chance of rain"],
    })
  })

  it("reports an unknown place as an error instead of inventing weather", async () => {
    const empty = (async () => new Response(JSON.stringify({}))) as unknown as typeof fetch
    await expect(getWeather("Atlantis", 1, empty)).rejects.toThrow(/Couldn't find/)
  })
})
