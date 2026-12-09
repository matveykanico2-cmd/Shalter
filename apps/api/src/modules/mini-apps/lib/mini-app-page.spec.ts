import { describe, expect, it } from "vitest";
import { miniAppPage } from "./mini-app-page.js";

describe("miniAppPage", () => {
  it("injects the bridge SDK into a full document with a head", () => {
    expect(miniAppPage({ appCode: "<html><head><title>App</title></head><body>x</body></html>" }, undefined))
      .toBe('<html><head>\n<script src="/js/shalter-web-app.js"></script><title>App</title></head><body>x</body></html>');
  });

  it("creates a head and injects the SDK when a full document has no head", () => {
    const html = miniAppPage({ appCode: "<!doctype html><html><body><main>App</main></body></html>" }, undefined);
    expect(html).toContain('<html>\n<head><script src="/js/shalter-web-app.js"></script></head>');
    expect(html).toContain("<main>App</main>");
  });

  it("does not inject the SDK twice", () => {
    const source = '<html><head><script src="/js/shalter-web-app.js"></script></head><body>x</body></html>';
    expect(miniAppPage({ appCode: source }, undefined)).toBe(source);
  });

  it("wraps fragments in a complete document and loads the SDK", () => {
    const html = miniAppPage({ appCode: "<main>App</main>", appName: "Demo" }, undefined);
    expect(html).toContain("<title>Demo</title>");
    expect(html).toContain('<script src="/js/shalter-web-app.js"></script>');
    expect(html).toContain("<body>\n<main>App</main>\n</body>");
  });
});
