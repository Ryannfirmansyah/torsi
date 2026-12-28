import { useState } from "react";
import { Link } from "react-router";
import type { PlantOverview, PlantStrip } from "@torsi/shared";
import { hours, percent, plural } from "../lib/format";
import { Tag } from "./ui";

const DAY = 86_400_000;

/** Month boundaries inside the window, placed as fractions of its width. */
function monthMarks(today: string, days: number): { at: number; label: string }[] {
  const end = Date.parse(`${today}T00:00:00Z`) + DAY;
  const start = end - days * DAY;
  const marks = [];
  for (let date = new Date(start); date.getTime() < end; date = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1))) {
    const at = (date.getTime() - start) / (days * DAY);
    if (at > 0 || date.getUTCDate() === 1) marks.push({ at, label: date.toLocaleString("en-GB", { month: "short", timeZone: "UTC" }) });
  }
  return marks;
}

/**
 * One line per machine, like the paper chart recorders in an engine room:
 * the line is solid while the machine can run and breaks where it stopped.
 */
export function PlantStrips({ overview }: { overview: PlantOverview }) {
  const marks = monthMarks(overview.today, overview.windowDays);
  return (
    <div className="strips">
      <div className="strips-scale" aria-hidden="true">
        <div className="strips-track">
          {marks.map((mark) => (
            <span key={mark.at} style={{ left: `${mark.at * 100}%` }}>
              {mark.label}
            </span>
          ))}
        </div>
        <span className="strips-head">Able to run</span>
      </div>
      <ul>
        {overview.strips.map((strip) => (
          <Strip key={strip.asset.id} strip={strip} marks={marks.map((mark) => mark.at)} days={overview.windowDays} />
        ))}
      </ul>
      <ul className="legend" aria-label="Key">
        <li>Most critical machines first</li>
        <li>
          <i className="key-run" /> Able to run
        </li>
        <li>
          <i className="key-stop" /> Stopped
        </li>
        <li>
          <i className="key-service" /> Service done
        </li>
        <li>
          <i className="key-late" /> Service done late
        </li>
      </ul>
    </div>
  );
}

function Strip({ strip, marks, days }: { strip: PlantStrip; marks: number[]; days: number }) {
  const [active, setActive] = useState<{ at: number; text: string } | null>(null);
  const ago = (fraction: number) => {
    const count = Math.round((1 - fraction) * days);
    return count === 0 ? "today" : count === 1 ? "yesterday" : `${count} days ago`;
  };
  // A mark is only a few pixels wide, so it is a shortcut for the mouse. Keyboards and screen
  // readers get the summary below and the full list on the machine's page.
  const mark = (at: number, text: string) => ({
    tabIndex: -1,
    onMouseEnter: () => setActive({ at, text }),
    onMouseLeave: () => setActive(null),
  });
  const late = strip.services.filter((service) => service.late).length;

  return (
    <li className="strip">
      <Tag code={strip.asset.code} />
      <span className="strip-name">{strip.asset.name}</span>
      <span className="hidden">
        {strip.asset.status === "down" ? "stopped now, " : ""}
        {plural(strip.stops.length, "stop")}, {plural(strip.services.length, "service")} done{late > 0 && `, ${late} of them late`}, able to run
      </span>
      <div className="strips-track" aria-hidden="true">
        <div className={strip.asset.status === "standby" ? "line standby" : "line"} />
        {marks.map((at) => (
          <i key={at} className="gridline" style={{ left: `${at * 100}%` }} />
        ))}
        {strip.stops.map((stop) => (
          <Link
            key={stop.workOrderId}
            to={`/work-orders/${stop.workOrderId}`}
            className="stop"
            style={{ left: `${stop.from * 100}%`, width: `${(stop.to - stop.from) * 100}%` }}
            {...mark(
              (stop.from + stop.to) / 2,
              `${stop.title}: stopped ${hours(stop.hours)}${stop.to === 1 && strip.asset.status === "down" ? " so far" : `, ${ago(stop.from)}`}`,
            )}
          />
        ))}
        {strip.services.map((service) => (
          <Link
            key={service.workOrderId}
            to={`/work-orders/${service.workOrderId}`}
            className={service.late ? "service late" : "service"}
            style={{ left: `${service.at * 100}%` }}
            {...mark(service.at, `${service.title}: done ${ago(service.at)}${service.late ? ", late" : ""}`)}
          />
        ))}
        {active && (
          <span className="tip" style={{ left: `${active.at * 100}%`, translate: `${-active.at * 100}% 0` }}>
            {active.text}
          </span>
        )}
      </div>
      <span className="strip-value">{percent(strip.availability)}</span>
    </li>
  );
}
