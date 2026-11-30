"use client";

import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, PolarAngleAxis, PolarGrid, Radar, RadarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

const COLORS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)", "var(--chart-6)"];
const tooltip = { contentStyle: { background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12, color: "var(--fg)" }, cursor: { fill: "var(--surface-2)" } } as const;
const tick = { fontSize: 11, fill: "var(--muted)" };

export function EmptyChart({ label = "No data yet" }: { label?: string }) {
  return <div className="flex h-full min-h-40 items-center justify-center text-sm text-subtle">{label}</div>;
}

export function BarList({ data, valueLabel = "Count", height = 260, horizontal = true, color = 0 }: { data: Array<{ name: string; value: number }>; valueLabel?: string; height?: number; horizontal?: boolean; color?: number }) {
  if (!data.length || data.every((d) => !d.value)) return <div style={{ height }}><EmptyChart /></div>;
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        {horizontal ? (
          <BarChart data={data} layout="vertical" margin={{ left: 8, right: 16, top: 4, bottom: 4 }}>
            <CartesianGrid horizontal={false} stroke="var(--chart-grid)" />
            <XAxis type="number" tick={tick} axisLine={false} tickLine={false} allowDecimals={false} />
            <YAxis type="category" dataKey="name" tick={tick} width={130} axisLine={false} tickLine={false} />
            <Tooltip {...tooltip} />
            <Bar dataKey="value" name={valueLabel} fill={COLORS[color % COLORS.length]} radius={[0, 4, 4, 0]} maxBarSize={22} />
          </BarChart>
        ) : (
          <BarChart data={data} margin={{ left: -16, right: 8, top: 4, bottom: 4 }}>
            <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
            <XAxis dataKey="name" tick={tick} axisLine={false} tickLine={false} interval={0} />
            <YAxis tick={tick} axisLine={false} tickLine={false} allowDecimals={false} />
            <Tooltip {...tooltip} />
            <Bar dataKey="value" name={valueLabel} fill={COLORS[color % COLORS.length]} radius={[4, 4, 0, 0]} maxBarSize={40} />
          </BarChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}

export function GroupedBars({ data, keys, height = 260 }: { data: Array<Record<string, string | number | null>>; keys: Array<{ key: string; label: string }>; height?: number }) {
  if (!data.length) return <div style={{ height }}><EmptyChart /></div>;
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ left: -16, right: 8, top: 4, bottom: 4 }}>
          <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
          <XAxis dataKey="name" tick={tick} axisLine={false} tickLine={false} interval={0} />
          <YAxis tick={tick} axisLine={false} tickLine={false} />
          <Tooltip {...tooltip} />
          <Legend wrapperStyle={{ fontSize: 11 }} />
          {keys.map((k, i) => <Bar key={k.key} dataKey={k.key} name={k.label} fill={COLORS[i % COLORS.length]} radius={[3, 3, 0, 0]} maxBarSize={26} />)}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function Donut({ data, height = 240 }: { data: Array<{ name: string; value: number }>; height?: number }) {
  const shown = data.filter((d) => d.value > 0);
  if (!shown.length) return <div style={{ height }}><EmptyChart /></div>;
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie data={shown} dataKey="value" nameKey="name" innerRadius="55%" outerRadius="82%" paddingAngle={2} stroke="var(--surface)">
            {shown.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
          </Pie>
          <Tooltip {...tooltip} />
          <Legend wrapperStyle={{ fontSize: 11 }} iconType="circle" />
        </PieChart>
      </ResponsiveContainer>
    </div>
  );
}

export function TrendArea({ data, keys, height = 240 }: { data: Array<Record<string, string | number>>; keys: Array<{ key: string; label: string }>; height?: number }) {
  if (!data.length) return <div style={{ height }}><EmptyChart /></div>;
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ left: -16, right: 8, top: 8, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
          <XAxis dataKey="name" tick={tick} axisLine={false} tickLine={false} minTickGap={24} />
          <YAxis tick={tick} axisLine={false} tickLine={false} allowDecimals={false} />
          <Tooltip {...tooltip} />
          {keys.length > 1 ? <Legend wrapperStyle={{ fontSize: 11 }} /> : null}
          {keys.map((k, i) => <Area key={k.key} type="monotone" dataKey={k.key} name={k.label} stroke={COLORS[i % COLORS.length]} fill={COLORS[i % COLORS.length]} fillOpacity={0.12} strokeWidth={2} />)}
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function ScoreRadar({ data, height = 260, keys = [{ key: "value", label: "Score" }] }: { data: Array<Record<string, string | number | null>>; height?: number; keys?: Array<{ key: string; label: string }> }) {
  if (!data.length) return <div style={{ height }}><EmptyChart /></div>;
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <RadarChart data={data} outerRadius="72%">
          <PolarGrid stroke="var(--chart-grid)" />
          <PolarAngleAxis dataKey="name" tick={tick} />
          <Tooltip {...tooltip} />
          {keys.length > 1 ? <Legend wrapperStyle={{ fontSize: 11 }} /> : null}
          {keys.map((k, i) => <Radar key={k.key} dataKey={k.key} name={k.label} stroke={COLORS[i % COLORS.length]} fill={COLORS[i % COLORS.length]} fillOpacity={0.18} />)}
        </RadarChart>
      </ResponsiveContainer>
    </div>
  );
}
