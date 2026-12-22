import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const source = await readFile(new URL("../src/features/weather/weather-data.js", import.meta.url), "utf8");
const { readForecast, validCoordinates, weatherDescription, formatWeatherPlace } = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);
test("reads location-time weather without confusing rainfall with precipitation", () => {
 const result = readForecast({ current: { time: "2026-12-13T13:15", temperature_2m: 25 }, timezone: "Asia/Kolkata", daily: { time: ["2026-12-13"], rain_sum: [4], precipitation_sum: [6], precipitation_probability_max: [70] }, hourly: { time: ["2026-12-13T12:00", "2026-12-13T13:00", "2026-12-13T14:00"], precipitation: [0,1,2], precipitation_probability: [10,40,70], temperature_2m: [24,25,26] } });
 assert.equal(result.daily[0].rain, 4); assert.equal(result.daily[0].precipitation, 6);
 assert.equal(result.hourly.length, 2); assert.equal(result.hourly[0].time, "2026-12-13T13:00");
});
test("validates coordinates and missing responses", () => {
 assert.equal(validCoordinates(17.4, 78.5), true); assert.equal(validCoordinates(91, 0), false);
 assert.equal(weatherDescription(95), "Thunderstorm"); assert.throws(() => readForecast({}));
});

test("formats a selected location with its own coordinates", () => {
 assert.deepEqual(formatWeatherPlace({ id: 1, name: "Hyderabad", admin1: "Telangana", country: "India", latitude: 17.38, longitude: 78.48 }), { id: 1, label: "Hyderabad, Telangana, India", lat: 17.38, lng: 78.48 });
 assert.equal(formatWeatherPlace({ name: "Invalid", latitude: 100, longitude: 0 }), null);
});
