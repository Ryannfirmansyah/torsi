import { useEffect, useState } from "react";
import { NavLink, Outlet, ScrollRestoration, useLocation } from "react-router";
import type { SessionUser } from "@torsi/shared";
import { api, queryClient } from "../lib/api";
import { labels } from "../lib/format";
import { useSession } from "../lib/session";
import { SignIn } from "../pages/SignIn";
import { ReportFault } from "./ReportFault";
import { Dialog, Form, Loaded, TextField, textOf, useChange } from "./ui";

const icons = {
  plant: "M2 14V7l4 2.5V7l4 2.5V3h4v11z",
  orders: "M4 2h8v12H4zM6.5 5.5h3M6.5 8h3M6.5 10.5h2",
  machines:
    "M8 5.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M12.6 3.4l-1.4 1.4M4.8 11.2l-1.4 1.4",
  plans: "M2.5 3.5h11v10h-11zM2.5 6.5h11M5.5 2v3M10.5 2v3",
  parts: "M2.5 5 8 2l5.5 3v6L8 14l-5.5-3zM2.5 5 8 8l5.5-3M8 8v6",
  reliability: "M2 13.5h12M3.5 11V8M6.5 11V4.5M9.5 11V6.5M12.5 11V3",
  team: "M6 7.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM1.5 13.5c0-2.5 2-4 4.5-4s4.5 1.5 4.5 4M10.5 3a2.3 2.3 0 0 1 0 4.4M12 9.8c1.6.5 2.5 1.8 2.5 3.7",
};

const pages: { to: string; label: string; icon: keyof typeof icons; for?: SessionUser["role"][] }[] = [
  { to: "/", label: "Plant", icon: "plant" },
  { to: "/work-orders", label: "Work orders", icon: "orders" },
  { to: "/assets", label: "Machines", icon: "machines" },
  { to: "/plans", label: "Services", icon: "plans" },
  { to: "/parts", label: "Parts", icon: "parts" },
  { to: "/reliability", label: "Reliability", icon: "reliability", for: ["admin", "planner"] },
  { to: "/team", label: "Team", icon: "team", for: ["admin"] },
];

export function Shell() {
  const session = useSession();
  return <Loaded query={session}>{(data) => (data.user ? <Frame user={data.user} /> : <SignIn demo={data.demo} />)}</Loaded>;
}

function Frame({ user }: { user: SessionUser }) {
  const { pathname } = useLocation();
  const signOut = useChange(
    () => api.delete("/session"),
    // A full reload also drops everything the last person had on screen.
    () => window.location.assign("/"),
  );
  const [changing, setChanging] = useState(false);
  useEffect(() => {
    // The session knows today's date, so look again after the page was left open overnight.
    const refresh = () => document.visibilityState === "visible" && void queryClient.invalidateQueries({ queryKey: ["session"] });
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, []);

  return (
    <div className="frame">
      <a className="skip" href="#content">
        Skip to content
      </a>
      <div className="rail">
        <p className="brand">
          <img src="/favicon.svg" alt="" width="26" height="26" />
          Torsi
        </p>
        <nav aria-label="Main">
          <ul>
            {pages
              .filter((page) => !page.for || page.for.includes(user.role))
              .map((page) => (
                <li key={page.to}>
                  <NavLink to={page.to} end={page.to === "/"}>
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d={icons[page.icon]} />
                    </svg>
                    {page.label}
                  </NavLink>
                </li>
              ))}
          </ul>
        </nav>
        <ReportFault key={pathname} />
        <div className="me">
          <p>
            <strong>{user.name}</strong>
            <br />
            {labels.role[user.role]}
          </p>
          <button type="button" onClick={() => setChanging(true)}>
            Password
          </button>
          <button type="button" onClick={() => signOut.run(undefined)} disabled={signOut.busy}>
            Sign out
          </button>
        </div>
      </div>
      <main id="content" tabIndex={-1}>
        <Outlet />
      </main>
      {changing && <PasswordDialog onClose={() => setChanging(false)} />}
      <ScrollRestoration />
    </div>
  );
}

function PasswordDialog({ onClose }: { onClose: () => void }) {
  const save = useChange(
    (values: FormData) => api.put("/session/password", { current: textOf(values, "current"), password: textOf(values, "password") }),
    onClose,
  );
  return (
    <Dialog title="Change your password" onClose={onClose}>
      <Form onSubmit={save.run} error={save.error} fields={save.fields} busy={save.busy} submit="Change password" onCancel={onClose}>
        <TextField label="Current password" name="current" type="password" autoComplete="current-password" error={save.fields.current} />
        <TextField
          label="New password"
          name="password"
          type="password"
          autoComplete="new-password"
          hint="At least 10 characters. Your other devices are signed out."
          error={save.fields.password}
        />
      </Form>
    </Dialog>
  );
}
