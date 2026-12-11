import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { useIsClient, useLocalStorageItem, useLocationSearch, useMediaQuery } from "@/lib/client-store";
import { I18nProvider, useI18n } from "@/lib/i18n/I18nProvider";

// These render on the server (no window), which is the same render a client does
// during hydration. They pin the snapshots that keep server and first-client HTML equal.
describe("browser-only hooks render a stable server snapshot", () => {
  it("useLocalStorageItem returns the server value, not storage", () => {
    function C() {
      return <span>{String(useLocalStorageItem("k", "server-default"))}</span>;
    }
    expect(renderToString(<C />)).toContain("server-default");
  });

  it("useLocationSearch is empty, useMediaQuery uses its server value, useIsClient is false", () => {
    function C() {
      return (
        <span>
          {JSON.stringify([useLocationSearch(), useMediaQuery("(x)"), useMediaQuery("(x)", true), useIsClient()])}
        </span>
      );
    }
    expect(renderToString(<C />)).toContain(JSON.stringify(["", false, true, false]).replace(/"/g, "&quot;"));
  });

  it("the locale renders as English left-to-right on the server", () => {
    function C() {
      const { locale, dir } = useI18n();
      return <span>{`${locale}-${dir}`}</span>;
    }
    expect(renderToString(<I18nProvider><C /></I18nProvider>)).toContain("en-ltr");
  });
});
