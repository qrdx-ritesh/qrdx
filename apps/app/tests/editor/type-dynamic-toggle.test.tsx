// @vitest-environment jsdom
// The Dynamic switch for types besides a website address: a hosted page or a
// redirect, bound to that type's form until switched back.
import { NextIntlClientProvider } from "next-intl";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import en from "@/messages/en.json";

const state = vi.hoisted(() => ({
  session: null as { user: { id: string } } | null,
}));
const routes = vi.hoisted(() => ({
  createDynamicCode: vi.fn(),
  createDynamicPage: vi.fn(),
  updateDynamicCode: vi.fn(),
}));

vi.mock("@repo/auth/client", () => ({
  authClient: {
    useSession: () => ({ data: state.session, isPending: false }),
  },
}));
vi.mock("@/lib/widget-routes/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/widget-routes/client")>()),
  ...routes,
}));

import {
  TypeDynamicToggle,
  useTypeDynamicStore,
} from "@/components/editor/type-dynamic-toggle";
import { useAuthStore } from "@/store/auth-store";
import { useQREditorStore } from "@/store/editor-store";
import { encodeQRContent } from "@/utils/qr-content-encoder";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const CARD = {
  type: "vcard",
  firstName: "Asha",
  lastName: "Rao",
  phone: "+91 98765 43210",
  email: "asha@example.com",
  organization: "Rao Studio",
  address: "12 Lake Road, Pune",
  note: "Weekdays only, call before visiting the studio",
} as const;
const STATIC_VALUE = encodeQRContent(CARD);
const SHORT_LINK = "https://qrdx.dev/q/abc1234";
const CREATED = {
  success: true,
  data: {
    id: "code_1",
    pageId: "page_1",
    shortLink: SHORT_LINK,
    destinationUrl: "https://qrdx.dev/p/abc1234",
    status: "active",
  },
};

let container: HTMLDivElement;
let root: Root;

function render() {
  act(() => {
    root.render(
      <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
        <TypeDynamicToggle />
      </NextIntlClientProvider>,
    );
  });
}

const choice = (label: string) =>
  [
    ...container.querySelectorAll<HTMLButtonElement>('button[role="radio"]'),
  ].find((button) => button.textContent?.startsWith(label));

async function pick(label: string) {
  await act(async () => {
    choice(label)?.click();
    for (let step = 0; step < 5; step++) await Promise.resolve();
  });
}

beforeEach(() => {
  state.session = { user: { id: "u_1" } };
  useAuthStore.setState({ isOpen: false, postLoginAction: null });
  useTypeDynamicStore.setState({ links: {} });
  useQREditorStore.setState({
    contentType: "vcard",
    value: STATIC_VALUE,
    contentConfigs: { vcard: CARD },
  });
  routes.createDynamicPage.mockReset().mockResolvedValue(CREATED);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("TypeDynamicToggle", () => {
  it("says how much smaller the grid gets", () => {
    render();
    expect(container.textContent).toMatch(/instead of \d+ × \d+/);
  });

  it("makes a page from the fields and the design, then switches back", async () => {
    render();
    await pick("Dynamic");
    expect(routes.createDynamicPage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "vcard",
        title: "Asha Rao",
        style: useQREditorStore.getState().themeState.styles,
      }),
      "en",
    );
    expect(useQREditorStore.getState().value).toBe(SHORT_LINK);
    expect(container.textContent).toContain("Edit page");

    // The form rewrites the value while typing: the short link stays.
    act(() => useQREditorStore.getState().setValue(STATIC_VALUE));
    expect(useQREditorStore.getState().value).toBe(SHORT_LINK);

    await pick("Static");
    expect(useQREditorStore.getState().value).toBe(STATIC_VALUE);
    expect(useTypeDynamicStore.getState().links.vcard).toBeUndefined();
  });

  it("says the page is behind once the details change", async () => {
    render();
    await pick("Dynamic");
    act(() =>
      useQREditorStore
        .getState()
        .setContentConfig("vcard", { ...CARD, firstName: "Anu" }),
    );
    expect(container.textContent).toContain(
      "The page still shows the details from when you made it.",
    );
  });

  it("asks a signed-out visitor to sign in first", async () => {
    state.session = null;
    render();
    await pick("Dynamic");
    expect(routes.createDynamicPage).not.toHaveBeenCalled();
    expect(useAuthStore.getState()).toMatchObject({
      isOpen: true,
      postLoginAction: { type: "MAKE_DYNAMIC" },
    });
  });

  it("shows nothing for a type without a dynamic form", () => {
    useQREditorStore.setState({ contentType: "upi" });
    render();
    expect(container.textContent).toBe("");
  });
});
