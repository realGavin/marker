import React, { useState } from "react";
import { StyleSheet, View, useWindowDimensions } from "react-native";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import { forecastTime, useCourseWeather, useForecast, type HourForecast } from "../lib/weather";
import { CourseDisclosure } from "./CourseDisclosure";
import { Text } from "./Typography";
import { tripColors } from "./theme";

function WeatherIcon({ forecast, size }: { forecast?: HourForecast | null; size: number }) {
  const phrase = forecast?.shortForecast.toLowerCase() ?? "";
  const night = forecast?.isDaytime === false;
  const symbol =
    !forecast ? "weather-sunny" :
    /thunder/.test(phrase) ? "weather-lightning-rainy" :
    /snow|sleet|ice/.test(phrase) ? "weather-snowy" :
    /rain|shower|drizzle/.test(phrase) ? "weather-rainy" :
    /fog|haze/.test(phrase) ? "weather-fog" :
    /partly|mostly sunny|mostly clear/.test(phrase) ? (night ? "weather-night-partly-cloudy" : "weather-partly-cloudy") :
    /cloud|overcast/.test(phrase) ? "weather-cloudy" :
    /clear|sunny/.test(phrase) ? (night ? "weather-night" : "weather-sunny") :
    /wind/.test(phrase) ? "weather-windy" : "weather-cloudy";
  const color = symbol === "weather-sunny" ? "#916619" : "#3B6287";
  return <MaterialCommunityIcons name={symbol} size={size} color={color} accessible={false} />;
}

const monthDay = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short", timeZone: "UTC" });

function daytimeCondition(forecast: HourForecast) {
  const phases = forecast.shortForecast.split(/\s+then\s+/i);
  const main = phases.find((phase) => /thunder|snow|sleet|ice|rain|shower|drizzle|fog|haze|wind/i.test(phase)) ?? phases[0];
  return forecast.precipPct == null
    ? main
    : main.replace(/^(?:slight )?chance(?: of)?\s+/i, "").replace(/\s+likely$/i, "");
}

function ForecastMetrics({ forecast, stacked = false }: { forecast: HourForecast | null; stacked?: boolean }) {
  const high = forecast ? `${Math.round(forecast.tempF)}°` : "—";
  const rain = forecast?.precipPct == null ? "—" : `${forecast.precipPct}%`;
  const wind = forecast?.windMph == null ? "—" : `${forecast.windMph} mph`;
  return stacked ? (
    <Text style={styles.meta}>High {high} · Rain {rain} · Wind {wind}</Text>
  ) : (
    <>
      <Text style={[styles.metric, styles.high, styles.temperature]}>{high}</Text>
      <Text style={[styles.metric, styles.rain]}>{rain}</Text>
      <Text style={[styles.metric, styles.wind]}>{wind}</Text>
    </>
  );
}

export function CourseWeather({ lat, lng, teeTime }: {
  lat?: number;
  lng?: number;
  teeTime: Date | null;
}) {
  const [open, setOpen] = useState(false);
  const { width, fontScale } = useWindowDimensions();
  const stacked = width / fontScale < 370;
  const forecast = useCourseWeather(lat, lng, open);
  const showTeeTime = open && teeTime !== null;
  const teeForecast = useForecast(showTeeTime ? lat : undefined, showTeeTime ? lng : undefined, teeTime);
  const noLocation = lat == null || lng == null || (lat === 0 && lng === 0);
  const days = forecast.data ?? [];

  return (
    <CourseDisclosure
      title="Weather"
      icon={<WeatherIcon size={29} />}
      subtitle={noLocation ? "Forecast unavailable" : "7-day daytime forecast"}
      expanded={open}
      onToggle={() => setOpen((value) => !value)}
    >
      {days.length > 0 ? (
        <>
          {!stacked && (
            <View style={styles.columns} accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <View style={styles.date} />
              <View style={styles.condition} />
              <Text style={[styles.metric, styles.high]}>High</Text>
              <Text style={[styles.metric, styles.rain]}>Rain</Text>
              <Text style={[styles.metric, styles.wind]}>Wind</Text>
            </View>
          )}
          {days.map(({ date, outlook, ended }, index) => {
            const calendarDate = new Date(`${date}T00:00:00Z`);
            const day = weekday.format(calendarDate);
            const label = `${index === 0 ? "Today" : day} · ${monthDay.format(calendarDate)}`;
            const condition = outlook?.shortForecast || (ended ? "Daytime forecast ended" : "Unavailable");
            const accessibilityLabel = [
              label, condition,
              outlook && `High ${Math.round(outlook.tempF)} degrees Fahrenheit`,
              outlook?.precipPct != null && `${outlook.precipPct}% rain chance`,
              outlook?.windMph != null && `Wind ${outlook.windMph} miles per hour`,
            ].filter(Boolean).join(", ");
            return (
              <View key={date} style={[styles.day, stacked && styles.stacked]} accessible accessibilityLabel={accessibilityLabel}>
                <Text style={[styles.dateText, !stacked && styles.date]}>{label}</Text>
                <View style={styles.condition}>
                  {outlook && <WeatherIcon forecast={outlook} size={18} />}
                  <Text style={[styles.meta, styles.conditionText]}>
                    {outlook ? daytimeCondition(outlook) : condition}
                  </Text>
                </View>
                {(!stacked || outlook) && <ForecastMetrics forecast={outlook} stacked={stacked} />}
              </View>
            );
          })}
          <Text style={[styles.meta, styles.source]}>National Weather Service · °F</Text>
        </>
      ) : (
        <Text style={styles.meta}>{!noLocation && forecast.isPending ? "Loading forecast…" : "Daytime forecast unavailable."}</Text>
      )}
      {showTeeTime && !teeForecast.isPending && (
        <Text style={[styles.meta, styles.source]}>
          {teeForecast.data
            ? `Tee time forecast · ${forecastTime(teeForecast.data.at, { weekday: "short", hour: "numeric" })} · ${teeForecast.data.tempF}° · ${teeForecast.data.shortForecast}`
            : "The forecast doesn’t cover your tee time yet."}
        </Text>
      )}
    </CourseDisclosure>
  );
}

const styles = StyleSheet.create({
  columns: { flexDirection: "row", alignItems: "center", gap: 4, paddingBottom: 3 },
  day: {
    minHeight: 34, flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 5,
    borderBottomWidth: StyleSheet.hairlineWidth, borderColor: tripColors.divider,
  },
  stacked: { flexDirection: "column", alignItems: "flex-start", paddingVertical: 8 },
  date: { flex: 1, minWidth: 0 },
  dateText: { fontSize: 12, fontWeight: "600", color: tripColors.text },
  condition: { flex: 1.25, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 4 },
  conditionText: { flexShrink: 1 },
  meta: { fontSize: 12, lineHeight: 17, color: tripColors.secondary },
  source: { marginTop: 6 },
  high: { width: 32 },
  rain: { width: 37 },
  wind: { width: 53 },
  metric: { textAlign: "right", fontSize: 12, color: tripColors.secondary, fontVariant: ["tabular-nums"] },
  temperature: { fontSize: 14, fontWeight: "700", color: tripColors.text },
});
