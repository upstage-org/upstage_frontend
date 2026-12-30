// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { reactive } from "vue";

const mocks = vi.hoisted(() => ({
  loadStripe: vi.fn(),
  paymentSecret: vi.fn(),
  error: vi.fn(),
  success: vi.fn(),
}));

vi.mock("@stripe/stripe-js/pure", () => ({ loadStripe: mocks.loadStripe }));
vi.mock("ant-design-vue", () => ({ message: { error: mocks.error, success: mocks.success } }));
vi.mock("config", () => ({
  default: { MODE: "Development", STRIPE_KEY: "pk_test_x", CLOUDFLARE_CAPTCHA_SITEKEY: "" },
}));
vi.mock("vue-turnstile", () => ({ default: { template: "<div />" } }));
vi.mock("components/Icon.vue", () => ({ default: { template: "<i />" } }));
vi.mock("services/graphql", () => ({
  paymentGraph: { paymentSecret: "paymentSecret", generateReceipt: "generateReceipt" },
}));
vi.mock("services/graphql/composable", () => ({
  useMutation: (service: string) => ({
    mutation: service === "paymentSecret" ? mocks.paymentSecret : vi.fn(),
  }),
}));

type Store = {
  donationPopup: { isActive: boolean; title?: string; amount?: number };
  receiptPopup: { isActive: boolean; donationDetails: { amount: number; date: string } };
  closeDonationPopup: () => void;
  openReceiptPopup: ReturnType<typeof vi.fn>;
  closeReceiptPopup: ReturnType<typeof vi.fn>;
};
let store: Store;
vi.mock("@stores/pinia/stage", () => ({ useStageStore: () => store }));

// Imported afresh for every test: the component caches the loaded Stripe
// instance at module level, as it should in the app.
let DonationPopup: (typeof import("./DonationPopup.vue"))["default"];

// A stand-in for Stripe.js that records how the component drives it.
const fakeStripe = () => {
  const handlers: Record<string, (event?: unknown) => void> = {};
  const element = {
    on: vi.fn((event: string, handler: (event?: unknown) => void) => {
      handlers[event] = handler;
    }),
    mount: vi.fn(),
    destroy: vi.fn(),
  };
  const elements = { create: vi.fn(() => element) };
  const stripe = {
    elements: vi.fn(() => elements),
    confirmPayment: vi.fn<(options: unknown) => Promise<{ error?: unknown }>>(async () => ({})),
  };
  return {
    stripe,
    elements,
    element,
    ready: () => handlers.ready?.(),
    loadError: (text: string) => handlers.loaderror?.({ error: { message: text } }),
  };
};

const open = async (amount = 20) => {
  const wrapper = mount(DonationPopup, { attachTo: document.body });
  store.donationPopup = { isActive: true, title: "Donate", amount };
  await flushPromises();
  return wrapper;
};

beforeEach(async () => {
  vi.resetModules();
  DonationPopup = (await import("./DonationPopup.vue")).default;
  Object.values(mocks).forEach((mock) => mock.mockReset());
  store = reactive({
    donationPopup: { isActive: false },
    receiptPopup: { isActive: false, donationDetails: { amount: 0, date: "" } },
    closeDonationPopup: () => {
      store.donationPopup = { isActive: false };
    },
    openReceiptPopup: vi.fn(),
    closeReceiptPopup: vi.fn(),
  }) as Store;
  mocks.paymentSecret.mockResolvedValue({ paymentSecret: "pi_1_secret_2" });
});

describe("DonationPopup", () => {
  it("does not load Stripe.js until the popup is opened", async () => {
    mount(DonationPopup);
    await flushPromises();
    expect(mocks.loadStripe).not.toHaveBeenCalled();
    expect(mocks.paymentSecret).not.toHaveBeenCalled();
  });

  it("asks for a payment secret in cents and mounts Stripe's payment form on it", async () => {
    const fake = fakeStripe();
    mocks.loadStripe.mockResolvedValue(fake.stripe);
    const wrapper = await open(12.5);

    expect(mocks.paymentSecret).toHaveBeenCalledWith({ amount: 1250 });
    expect(mocks.loadStripe).toHaveBeenCalledWith("pk_test_x");
    expect(fake.stripe.elements).toHaveBeenCalledWith(
      expect.objectContaining({ clientSecret: "pi_1_secret_2" }),
    );
    expect(fake.elements.create).toHaveBeenCalledWith("payment");
    expect(fake.element.mount).toHaveBeenCalledWith(
      wrapper.find('[data-testid="donation-payment"]').element,
    );
  });

  it("keeps Donate disabled until Stripe's form is ready", async () => {
    const fake = fakeStripe();
    mocks.loadStripe.mockResolvedValue(fake.stripe);
    const wrapper = await open();
    const button = wrapper.find('button[type="submit"]');
    expect(button.attributes("disabled")).toBeDefined();
    fake.ready();
    await flushPromises();
    expect(button.attributes("disabled")).toBeUndefined();
  });

  it("tells the donor when Stripe cannot show the form", async () => {
    const fake = fakeStripe();
    mocks.loadStripe.mockResolvedValue(fake.stripe);
    const wrapper = await open();
    fake.loadError("No such payment_intent");
    await flushPromises();
    expect(mocks.error).toHaveBeenCalledWith("No such payment_intent");
    expect(wrapper.find('button[type="submit"]').attributes("disabled")).toBeDefined();
  });

  it("confirms the payment, closes and offers a receipt for the donated amount", async () => {
    const fake = fakeStripe();
    mocks.loadStripe.mockResolvedValue(fake.stripe);
    const wrapper = await open(20);
    fake.ready();
    await wrapper.find("form").trigger("submit");
    await flushPromises();

    expect(fake.stripe.confirmPayment).toHaveBeenCalledWith(
      expect.objectContaining({ redirect: "if_required" }),
    );
    expect(mocks.success).toHaveBeenCalled();
    expect(store.donationPopup.isActive).toBe(false);
    expect(store.openReceiptPopup).toHaveBeenCalledWith(expect.objectContaining({ amount: 20 }));
    expect(fake.element.destroy).toHaveBeenCalled();
  });

  it("shows the card error and keeps the popup open when the payment fails", async () => {
    const fake = fakeStripe();
    fake.stripe.confirmPayment.mockResolvedValue({
      error: { type: "card_error", message: "Your card was declined." },
    });
    mocks.loadStripe.mockResolvedValue(fake.stripe);
    const wrapper = await open();
    fake.ready();
    await wrapper.find("form").trigger("submit");
    await flushPromises();

    expect(mocks.error).toHaveBeenCalledWith("Your card was declined.");
    expect(store.donationPopup.isActive).toBe(true);
    expect(store.openReceiptPopup).not.toHaveBeenCalled();
  });

  it("reports a failed Stripe.js load and tries again on the next open", async () => {
    mocks.loadStripe.mockRejectedValueOnce(new Error("Failed to load Stripe.js"));
    const wrapper = await open();
    expect(mocks.error).toHaveBeenCalledWith("Failed to load Stripe.js");

    const fake = fakeStripe();
    mocks.loadStripe.mockResolvedValue(fake.stripe);
    store.closeDonationPopup();
    await flushPromises();
    store.donationPopup = { isActive: true, title: "Donate", amount: 5 };
    await flushPromises();
    expect(mocks.loadStripe).toHaveBeenCalledTimes(2);
    expect(fake.element.mount).toHaveBeenCalled();
    wrapper.unmount();
  });

  it("does not mount the form if the popup was closed while Stripe.js was loading", async () => {
    const fake = fakeStripe();
    let release: (value: unknown) => void = () => {};
    mocks.loadStripe.mockReturnValue(new Promise((resolve) => (release = resolve)));
    await open();
    store.closeDonationPopup();
    await flushPromises();
    release(fake.stripe);
    await flushPromises();
    expect(fake.stripe.elements).not.toHaveBeenCalled();
  });
});
