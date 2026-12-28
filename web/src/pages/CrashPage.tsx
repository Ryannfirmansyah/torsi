import { useTitle } from "../components/ui";

/** Shown when a page fails in a way nobody expected, instead of a list of code. */
export function CrashPage() {
  useTitle("Something went wrong");
  return (
    <main className="crash">
      <h1>This page could not be shown</h1>
      <p>Your work is safe: what you saved before is on the server.</p>
      <p>
        <a href="/">Back to the plant</a>
      </p>
    </main>
  );
}
