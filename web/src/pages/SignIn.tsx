import { useState } from "react";
import type { SessionInfo } from "@torsi/shared";
import { api, queryClient } from "../lib/api";
import { labels } from "../lib/format";
import { Form, TextField, textOf, useChange, useTitle } from "../components/ui";

export function SignIn({ demo }: { demo: SessionInfo["demo"] }) {
  useTitle("Sign in");
  const [account, setAccount] = useState("");
  const signIn = useChange(
    (body: { email: string; password: string }) => api.post("/session", body),
    () => queryClient.invalidateQueries({ queryKey: ["session"] }),
  );
  return (
    <main className="sign-in">
      <div className="sign-in-box">
        <p className="brand">
          <img src="/favicon.svg" alt="" width="34" height="34" />
          Torsi
        </p>
        <h1>Sign in to the maintenance log</h1>
        <Form
          onSubmit={(values) => signIn.run({ email: textOf(values, "email"), password: textOf(values, "password") })}
          error={signIn.error}
          busy={signIn.busy}
          submit="Sign in"
        >
          <TextField label="Email" name="email" type="email" autoComplete="username" autoFocus />
          <TextField label="Password" name="password" type="password" autoComplete="current-password" />
        </Form>
      </div>
      {demo && demo.accounts.length > 0 && (
        <section className="demo" aria-labelledby="demo-title">
          <h2 id="demo-title">Try the sample plant</h2>
          <p>An invented seafood factory with a year of history. Each role sees and does different things.</p>
          <ul>
            {demo.accounts.map((person) => (
              <li key={person.email}>
                <button
                  type="button"
                  disabled={signIn.busy}
                  aria-busy={(signIn.busy && account === person.email) || undefined}
                  onClick={() => {
                    setAccount(person.email);
                    signIn.run({ email: person.email, password: demo.password });
                  }}
                >
                  <strong>{person.name}</strong>
                  <span>{labels.role[person.role]}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
