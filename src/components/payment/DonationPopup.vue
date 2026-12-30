<script>
import { computed, nextTick, ref, shallowRef, watch } from "vue";
import { useStageStore } from "@stores/pinia/stage";
import Icon from "components/Icon.vue";
import { paymentGraph } from "services/graphql";
import { useMutation } from "services/graphql/composable";
import { message } from "ant-design-vue";
import { loadStripe } from "@stripe/stripe-js/pure";
import Turnstile from "vue-turnstile";
import config from "config";

// Stripe.js (the ~200 KB script from js.stripe.com) is fetched the first time
// a donation form is shown, never on page load: the `/pure` entry point has no
// import side effect. A failed load is not cached, so reopening retries.
let stripePromise;
const getStripe = () => {
  stripePromise ??= loadStripe(config.STRIPE_KEY).catch((error) => {
    stripePromise = undefined;
    throw error;
  });
  return stripePromise;
};

export default {
  components: { Icon, Turnstile },
  setup() {
    const stageStore = useStageStore();
    const isActive = computed(() => stageStore.donationPopup.isActive);
    const title = computed(() => stageStore.donationPopup.title);
    const amount = computed(() => stageStore.donationPopup.amount);
    const isReceiptPopupActive = computed(() => stageStore.receiptPopup.isActive);
    const donationDetails = computed(() => stageStore.receiptPopup.donationDetails);
    const loading = ref(false);
    const clientSecret = ref();
    const isReceiptFormActive = ref(false);
    const donorName = ref("");
    const generating = ref(false);
    const isProduction = config.MODE === "Production";
    const siteKey = config.CLOUDFLARE_CAPTCHA_SITEKEY;
    const captchaToken = ref("");
    const captcha = ref(null);

    // Stripe objects are kept out of Vue's reactivity (shallowRef): they are
    // opaque handles into Stripe's iframe, not state.
    const stripe = shallowRef();
    const elements = shallowRef();
    const paymentElement = shallowRef();
    const paymentMount = ref(null);
    const paymentReady = ref(false);

    const destroyPaymentElement = () => {
      paymentElement.value?.destroy();
      paymentElement.value = undefined;
      elements.value = undefined;
      paymentReady.value = false;
    };

    const resetPaymentState = () => {
      destroyPaymentElement();
      clientSecret.value = undefined;
      captchaToken.value = "";
      captcha.value?.reset();
      loading.value = false;
    };

    // Mounts Stripe's Payment Element for the PaymentIntent behind `secret`.
    const mountPaymentElement = async (secret) => {
      destroyPaymentElement();
      try {
        const instance = await getStripe();
        await nextTick();
        // The popup may have been closed, or a newer secret issued, meanwhile.
        if (clientSecret.value !== secret || !paymentMount.value) return;
        if (!instance) throw new Error("Stripe is not available");
        stripe.value = instance;
        elements.value = instance.elements({
          clientSecret: secret,
          appearance: { theme: "flat" },
        });
        const element = elements.value.create("payment");
        element.on("ready", () => {
          paymentReady.value = true;
        });
        // Stripe could not show the form (bad or expired secret, blocked
        // request): say so instead of leaving an empty box.
        element.on("loaderror", (event) => {
          message.error(event?.error?.message || "Failed to load the payment form");
        });
        element.mount(paymentMount.value);
        paymentElement.value = element;
      } catch (error) {
        message.error(error?.message || "Failed to load the payment form");
      }
    };

    const close = () => {
      resetPaymentState();
      stageStore.closeDonationPopup();
    };

    const closeReceiptPopup = () => {
      stageStore.closeReceiptPopup();
    };

    const openReceiptForm = () => {
      isReceiptPopupActive.value = false;
      isReceiptFormActive.value = true;
      closeReceiptPopup();
    };

    const closeReceiptForm = () => {
      isReceiptFormActive.value = false;
      donorName.value = "";
    };

    const { mutation: paymentSecret } = useMutation(paymentGraph.paymentSecret);
    const { mutation: generateReceiptMutation } = useMutation(paymentGraph.generateReceipt);

    watch(
      () => isActive.value,
      (active) => {
        if (!active) {
          resetPaymentState();
        }
      },
    );

    watch(clientSecret, (secret) => {
      if (secret) mountPaymentElement(secret);
    });

    watch(
      () => [isActive.value, captchaToken.value],
      async ([active, token]) => {
        if (!active) return;
        if (isProduction && siteKey && !token) {
          return;
        }

        loading.value = true;
        const payload = {
          amount: parseFloat(amount.value) * 100,
          ...(token ? { token } : {}),
        };
        try {
          const res = await paymentSecret(payload);
          if (res.paymentSecret) {
            clientSecret.value = res.paymentSecret;
          } else {
            message.error("Stripe Error!");
            captcha.value?.reset();
            captchaToken.value = "";
          }
        } catch (error) {
          captcha.value?.reset();
          captchaToken.value = "";
          message.error(error.message || "Failed to initialize payment");
        } finally {
          loading.value = false;
        }
      },
    );

    const donateToUpstage = async () => {
      if (!stripe.value || !elements.value) return;
      try {
        loading.value = true;
        const { error } = await stripe.value.confirmPayment({
          elements: elements.value,
          confirmParams: { return_url: window.location.href },
          redirect: "if_required",
        });
        if (error) {
          // Card and validation errors carry a message meant for the donor.
          const forDonor = error.type === "card_error" || error.type === "validation_error";
          message.error(forDonor && error.message ? error.message : "Donate to UpStage failure!");
        } else {
          message.success("Donate to UpStage success!");
          const donated = amount.value;
          close();
          stageStore.openReceiptPopup({
            amount: donated,
            date: new Date().toLocaleDateString(),
          });
        }
      } catch (error) {
        message.error(error.message);
      } finally {
        loading.value = false;
      }
    };

    const generateReceipt = async () => {
      try {
        generating.value = true;

        const result = await generateReceiptMutation({
          receivedFrom: donorName.value,
          description: "Donation",
          amount: donationDetails.value.amount.toString(),
          date: donationDetails.value.date,
        });

        if (!result.generateReceipt) {
          throw new Error("Failed to generate receipt");
        }

        const { fileBase64, fileName } = result.generateReceipt;

        const byteCharacters = atob(fileBase64);
        const byteNumbers = new Array(byteCharacters.length);
        for (let i = 0; i < byteCharacters.length; i++) {
          byteNumbers[i] = byteCharacters.charCodeAt(i);
        }
        const byteArray = new Uint8Array(byteNumbers);
        const blob = new Blob([byteArray], { type: "application/pdf" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = fileName;
        link.click();
        URL.revokeObjectURL(url);

        message.success("Receipt downloaded and sent!");
        closeReceiptForm();
      } catch (error) {
        message.error("Failed to generate receipt: " + error.message);
      } finally {
        generating.value = false;
      }
    };

    return {
      isActive,
      close,
      title,
      amount,
      loading,
      donateToUpstage,
      paymentMount,
      paymentReady,
      isReceiptPopupActive,
      isReceiptFormActive,
      donationDetails,
      donorName,
      openReceiptForm,
      closeReceiptPopup,
      closeReceiptForm,
      generateReceipt,
      generating,
      isProduction,
      siteKey,
      captchaToken,
      captcha,
      clientSecret,
    };
  },
};
</script>

<template>
  <transition name="fade">
    <div v-show="isActive" class="modal" :class="{ 'is-active': isActive }">
      <div class="modal-background" @click="close"></div>
      <div class="modal-content">
        <div class="card">
          <a href="#" class="card-header-icon" @click="close">
            <span class="icon">
              <Icon src="close.svg" />
            </span>
          </a>
          <div class="card-header">
            <span class="card-header-title">{{ title }}</span>
          </div>
          <div class="card-content">
            <form v-if="isActive" @submit.prevent="donateToUpstage">
              <Turnstile
                v-if="isProduction"
                ref="captcha"
                v-model="captchaToken"
                :site-key="siteKey"
              />
              <div v-if="clientSecret" ref="paymentMount" data-testid="donation-payment"></div>
              <br />
              <div class="button-donate">
                <button
                  class="button is-primary"
                  type="submit"
                  :class="{ 'is-loading': loading }"
                  :disabled="
                    loading ||
                    !clientSecret ||
                    !paymentReady ||
                    (isProduction && !!siteKey && !captchaToken)
                  "
                >
                  <span>Donate USD$ {{ amount }}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </div>
  </transition>
  <transition name="fade">
    <div v-if="isReceiptPopupActive" class="modal" :class="{ 'is-active': isReceiptPopupActive }">
      <div class="modal-background" @click="closeReceiptPopup"></div>
      <div class="modal-content">
        <div class="card">
          <div class="card-header">
            <span class="card-header-title">Would you like a receipt?</span>
          </div>
          <div class="card-content">
            <div class="buttons">
              <button class="button is-primary" @click="openReceiptForm">Yes</button>
              <button class="button" @click="closeReceiptPopup">No</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </transition>

  <transition name="fade">
    <div v-if="isReceiptFormActive" class="modal" :class="{ 'is-active': isReceiptFormActive }">
      <div class="modal-background" @click="closeReceiptForm"></div>
      <div class="modal-content">
        <div class="card">
          <a href="#" class="card-header-icon" @click="closeReceiptForm">
            <span class="icon">
              <Icon src="close.svg" />
            </span>
          </a>
          <div class="card-header">
            <span class="card-header-title">Donation Receipt</span>
          </div>
          <div class="card-content">
            <form @submit.prevent="generateReceipt">
              <div class="field">
                <label class="label">Received from</label>
                <div class="control">
                  <input v-model="donorName" class="input" type="text" required />
                </div>
              </div>
              <div class="field">
                <label class="label">Amount</label>
                <div class="control">
                  <input class="input" type="text" :value="`$${donationDetails.amount}`" disabled />
                </div>
              </div>
              <div class="field">
                <label class="label">Date</label>
                <div class="control">
                  <input class="input" type="text" :value="donationDetails.date" disabled />
                </div>
              </div>
              <div class="field">
                <label class="label">Description</label>
                <div class="control">
                  <input class="input" type="text" value="Donation" disabled />
                </div>
              </div>
              <div class="buttons">
                <button
                  class="button is-primary"
                  type="submit"
                  :class="{ 'is-loading': generating }"
                  :disabled="generating"
                >
                  Download PDF
                </button>
                <button class="button" @click="closeReceiptForm">Cancel</button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </div>
  </transition>
</template>

<style scoped lang="scss">
.card-icon {
  position: absolute;
  display: block;
  height: 100%;
  line-height: 40px;
}

.card-input {
  position: inherit;
  display: block;
  margin-left: 1.5rem;
  border: none;
  background-color: transparent;
  width: calc(100% - 1.5rem);
  font-family: inherit;
}

card-input:focus {
  border-color: inherit;
  -webkit-box-shadow: none;
  box-shadow: none;
}

.block-input {
  margin-bottom: 18px;
}

.card-secret-info {
  display: grid;
  grid-template-columns: 1fr 1fr;
}

.button-donate {
  display: grid;
  grid-template-columns: 1fr;
}

.card-header-icon {
  position: absolute;
  right: 0;
}

.modal {
  z-index: 1000;
}

.buttons {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}
</style>
