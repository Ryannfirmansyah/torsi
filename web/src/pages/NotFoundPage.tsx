import { Link } from "react-router";
import { PageHeader, useTitle } from "../components/ui";

export function NotFoundPage() {
  useTitle("Page not found");
  return (
    <>
      <PageHeader title="Page not found" />
      <p>
        There is nothing at this address. Go to the <Link to="/">plant overview</Link> or look up a <Link to="/assets">machine</Link>.
      </p>
    </>
  );
}
