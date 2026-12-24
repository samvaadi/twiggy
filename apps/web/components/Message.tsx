"use client";
import { memo, type ReactNode } from "react";
import { type ToolRun, toolRun, toolRuns } from "@/lib/genie/results";
import type { Cart, GenieMessage, Order, Preview } from "@/lib/types";
import { OrderCard } from "./OrderCard";
import { HighValueCard, PreviewCard } from "./PreviewCard";
import { ToolStep } from "./ToolStep";

interface Props { message: GenieMessage; earlier: GenieMessage[]; latest: boolean; busy: boolean; cart: Cart | null; send: (text: string) => void }

const orderId = (r: ToolRun) => (["place_order", "track_order"].includes(r.name) && r.state === "ok" ? String(r.data!.order_id) : null);

export const Message = memo(function Message({ message, earlier, latest, busy, cart, send }: Props) {
  if (message.role === "user") return <div className="said"><RichText text={message.parts.map((p) => (p.type === "text" ? p.text : "")).join("")} /></div>;

  const runs = toolRuns(message);
  const lastPreview = runs.findLast((r) => r.name === "preview_order" && r.state === "ok");
  // Each order gets one live card, where it first appeared.
  const shown = new Set(earlier.flatMap(toolRuns).map(orderId));
  const newOrders = runs.filter((r, i) => orderId(r) && !shown.has(orderId(r)) && runs.findIndex((x) => orderId(x) === orderId(r)) === i);
  const challenge = runs.find((r) => r.error?.code === "HIGH_VALUE_CONFIRMATION_REQUIRED");
  const info = message.metadata;
  const working = latest && busy;

  return (
    <div className="reply">
      {message.parts.map((part, i) => {
        if (part.type === "text") return part.text.trim() ? <div key={i} className="text"><RichText text={part.text} /></div> : null;
        const run = toolRun(part);
        return run && <ToolStep key={run.id} run={run.state === "running" && !working ? { ...run, state: "stopped" } : run} />;
      })}
      {lastPreview && <PreviewCard preview={lastPreview.data as unknown as Preview} active={latest && !busy} cart={cart} send={send} />}
      {challenge && <HighValueCard total={Number(challenge.error!.total)} active={latest && !busy} send={send} />}
      {newOrders.map((r) => <OrderCard key={orderId(r)} initial={r.data as unknown as Order} />)}
      {info?.ms !== undefined && (
        <p className="info">{[runs.length && `${runs.length} tool ${runs.length === 1 ? "call" : "calls"}`, `${(info.ms / 1000).toFixed(1)} s`, info.model].filter(Boolean).join(" · ")}</p>
      )}
    </div>
  );
});

/** Paragraphs, simple lists and **bold**. Everything else stays plain text, so model output can never become HTML. */
function RichText({ text }: { text: string }) {
  const bold = (line: string): ReactNode[] => line.split(/\*\*(.+?)\*\*/g).map((s, i) => (i % 2 ? <strong key={i}>{s}</strong> : s));
  return text.trim().split(/\n+/).map((line, i) => {
    const item = /^\s*[-*•]\s+(.*)$/.exec(line);
    return item ? <p key={i} className="item">{bold(item[1]!)}</p> : <p key={i}>{bold(line)}</p>;
  });
}
