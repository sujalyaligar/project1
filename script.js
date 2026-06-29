document.addEventListener("DOMContentLoaded", () => {
  if (window.lucide) {
    window.lucide.createIcons();
  }

  const header = document.querySelector(".site-header");
  const menuToggle = document.querySelector(".menu-toggle");
  const mobileMenu = document.querySelector(".mobile-menu");

  const closeMenu = () => {
    menuToggle?.setAttribute("aria-expanded", "false");
    mobileMenu?.classList.remove("open");
    document.body.classList.remove("menu-open");
  };

  menuToggle?.addEventListener("click", () => {
    const open = menuToggle.getAttribute("aria-expanded") === "true";
    menuToggle.setAttribute("aria-expanded", String(!open));
    mobileMenu.classList.toggle("open", !open);
    document.body.classList.toggle("menu-open", !open);
  });

  document.querySelectorAll(".mobile-menu a").forEach((link) => link.addEventListener("click", closeMenu));

  window.addEventListener("scroll", () => {
    header?.classList.toggle("scrolled", window.scrollY > 90);
  }, { passive: true });

  const revealObserver = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add("visible");
        revealObserver.unobserve(entry.target);
      }
    });
  }, { threshold: 0.12 });

  document.querySelectorAll(".reveal").forEach((el) => revealObserver.observe(el));

  const countObserver = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      const target = Number(entry.target.dataset.count);
      const decimal = String(target).includes(".");
      const start = performance.now();
      const duration = 1200;

      const tick = (time) => {
        const progress = Math.max(0, Math.min((time - start) / duration, 1));
        const eased = 1 - Math.pow(1 - progress, 3);
        entry.target.textContent = decimal ? (target * eased).toFixed(1) : Math.round(target * eased);
        if (progress < 1) requestAnimationFrame(tick);
      };

      requestAnimationFrame(tick);
      countObserver.unobserve(entry.target);
    });
  }, { threshold: 0.5 });

  document.querySelectorAll("[data-count]").forEach((el) => countObserver.observe(el));

  const filterButtons = document.querySelectorAll("[data-filter]");
  const programCards = document.querySelectorAll(".program-card");
  filterButtons.forEach((button) => {
    button.addEventListener("click", () => {
      filterButtons.forEach((item) => item.classList.remove("active"));
      button.classList.add("active");
      const filter = button.dataset.filter;
      programCards.forEach((card) => {
        card.classList.toggle("hidden", filter !== "all" && card.dataset.category !== filter);
      });
    });
  });

  document.querySelector("#bmi-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const height = Number(document.querySelector("#height").value) / 100;
    const weight = Number(document.querySelector("#weight").value);
    const result = weight / (height * height);
    const resultBox = document.querySelector("#bmi-result");
    let category = "healthy range";
    if (result < 18.5) category = "below the healthy range";
    if (result >= 25 && result < 30) category = "above the healthy range";
    if (result >= 30) category = "in the high range";
    resultBox.querySelector("strong").textContent = result.toFixed(1);
    resultBox.querySelector("p").textContent = `This is ${category}.`;
  });

  const testimonials = [...document.querySelectorAll(".testimonial")];
  let activeTestimonial = 0;
  const showTestimonial = (index) => {
    activeTestimonial = (index + testimonials.length) % testimonials.length;
    testimonials.forEach((item, i) => item.classList.toggle("active", i === activeTestimonial));
  };
  document.querySelectorAll("[data-slide]").forEach((button) => {
    button.addEventListener("click", () => showTestimonial(activeTestimonial + (button.dataset.slide === "next" ? 1 : -1)));
  });

  const billingButtons = document.querySelectorAll("[data-billing]");
  billingButtons.forEach((button) => {
    button.addEventListener("click", () => {
      billingButtons.forEach((item) => item.classList.remove("active"));
      button.classList.add("active");
      document.querySelectorAll(".price strong[data-monthly]").forEach((price) => {
        price.textContent = price.dataset[button.dataset.billing];
      });
    });
  });

  document.querySelectorAll(".faq-item button").forEach((button) => {
    button.addEventListener("click", () => {
      const item = button.closest(".faq-item");
      document.querySelectorAll(".faq-item").forEach((faq) => {
        if (faq !== item) faq.classList.remove("active");
      });
      item.classList.toggle("active");
    });
  });

  const modal = document.querySelector(".video-modal");
  const toggleModal = (open) => {
    modal?.classList.toggle("open", open);
    modal?.setAttribute("aria-hidden", String(!open));
    document.body.classList.toggle("modal-open", open);
  };
  document.querySelector("[data-video-open]")?.addEventListener("click", () => toggleModal(true));
  document.querySelectorAll("[data-video-close]").forEach((button) => button.addEventListener("click", () => toggleModal(false)));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      toggleModal(false);
      closeMenu();
    }
  });

  const toast = document.querySelector("#toast");
  const authModal = document.querySelector("#auth-modal");
  const accountModal = document.querySelector("#account-modal");
  const state = { user: null, membership: null, pendingPlan: null };

  const showToast = (message, error = false) => {
    toast.querySelector("span").textContent = message;
    toast.classList.toggle("error", error);
    toast.classList.add("show");
    window.setTimeout(() => toast.classList.remove("show"), 3800);
  };

  const api = async (url, options = {}) => {
    const response = await fetch(url, {
      credentials: "same-origin",
      ...options,
      headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Something went wrong.");
    return data;
  };

  const closeAppModals = () => {
    document.querySelectorAll(".app-modal").forEach((item) => {
      item.classList.remove("open");
      item.setAttribute("aria-hidden", "true");
    });
    document.body.classList.remove("modal-open");
  };

  const openAppModal = (modal) => {
    closeAppModals();
    modal.classList.add("open");
    modal.setAttribute("aria-hidden", "false");
    document.body.classList.add("modal-open");
  };

  const selectAuthTab = (tab) => {
    document.querySelectorAll("[data-auth-tab]").forEach((button) => button.classList.toggle("active", button.dataset.authTab === tab));
    document.querySelectorAll("[data-auth-form]").forEach((form) => form.classList.toggle("active", form.dataset.authForm === tab));
  };

  const openAuth = (tab = "login") => {
    selectAuthTab(tab);
    openAppModal(authModal);
    closeMenu();
  };

  const renderAccount = () => {
    document.querySelectorAll("[data-auth-open]").forEach((button) => {
      button.textContent = state.user ? "My account" : "Log in";
    });
    if (!state.user) return;
    document.querySelector("[data-member-name]").textContent = state.user.name.split(" ")[0];
    document.querySelector("[data-member-email]").textContent = state.user.email;
    const verificationPanel = document.querySelector("[data-verification-panel]");
    verificationPanel.classList.toggle("verified", state.user.emailVerified);
    document.querySelector("[data-verification-text]").textContent = state.user.emailVerified ? "Email verified" : "Email verification pending";
    document.querySelector(".admin-link").classList.toggle("hidden", state.user.role !== "admin");
    const plan = document.querySelector("[data-membership-plan]");
    const status = document.querySelector("[data-membership-status]");
    const cancel = document.querySelector(".cancel-membership");
    if (state.membership) {
      plan.textContent = state.membership.planName;
      const validUntil = state.membership.currentPeriodEnd ? ` · valid until ${new Date(`${state.membership.currentPeriodEnd.replace(" ", "T")}Z`).toLocaleDateString()}` : "";
      const ending = state.membership.cancelAtPeriodEnd ? " · ends after current period" : "";
      status.textContent = `${state.membership.billing} membership · ${state.membership.status}${validUntil}${ending}`;
      cancel.classList.toggle("hidden", state.membership.status !== "active" || state.membership.cancelAtPeriodEnd);
    } else {
      plan.textContent = "No active plan";
      status.textContent = "Choose a membership to begin your strongest chapter.";
      cancel.classList.add("hidden");
    }
  };

  const loadAccount = async () => {
    try {
      const data = await api("/api/auth/me");
      state.user = data.user;
      state.membership = data.membership;
      renderAccount();
    } catch {
      state.user = null;
      state.membership = null;
      renderAccount();
    }
  };

  document.querySelectorAll("[data-app-close]").forEach((button) => button.addEventListener("click", closeAppModals));
  document.querySelectorAll("[data-auth-open]").forEach((button) => {
    button.addEventListener("click", () => {
      if (state.user) openAppModal(accountModal);
      else openAuth();
      closeMenu();
    });
  });
  document.querySelectorAll("[data-auth-tab]").forEach((button) => button.addEventListener("click", () => selectAuthTab(button.dataset.authTab)));

  const completeAuth = async (form, endpoint) => {
    const errorBox = form.querySelector(".form-error");
    const submit = form.querySelector('button[type="submit"]');
    errorBox.textContent = "";
    submit.classList.add("loading");
    try {
      const data = await api(endpoint, { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(form))) });
      state.user = data.user;
      state.membership = data.membership;
      renderAccount();
      form.reset();
      closeAppModals();
      showToast(`Welcome, ${state.user.name.split(" ")[0]}!`);
      if (data.verificationUrl) console.info("Local verification link:", data.verificationUrl);
      if (state.pendingPlan) {
        const plan = state.pendingPlan;
        state.pendingPlan = null;
        await startCheckout(plan);
      }
    } catch (error) {
      errorBox.textContent = error.message;
    } finally {
      submit.classList.remove("loading");
    }
  };

  document.querySelector("#login-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    completeAuth(event.currentTarget, "/api/auth/login");
  });
  document.querySelector("#register-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    completeAuth(event.currentTarget, "/api/auth/register");
  });
  document.querySelector("#forgot-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const submit = form.querySelector('button[type="submit"]');
    const errorBox = form.querySelector(".form-error");
    submit.classList.add("loading");
    errorBox.textContent = "";
    try {
      const data = await api("/api/auth/forgot-password", { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(form))) });
      form.reset();
      showToast(data.message);
      const localPanel = document.querySelector("[data-local-reset]");
      if (data.resetUrl) {
        document.querySelector("[data-local-reset-link]").dataset.href = data.resetUrl;
        localPanel.classList.remove("hidden");
      } else {
        localPanel.classList.add("hidden");
        selectAuthTab("login");
      }
    } catch (error) {
      errorBox.textContent = error.message;
    } finally {
      submit.classList.remove("loading");
    }
  });
  document.querySelector("[data-local-reset-link]")?.addEventListener("click", (event) => {
    const href = event.currentTarget.dataset.href;
    if (href) window.location.href = href;
  });
  document.querySelector("#reset-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const submit = form.querySelector('button[type="submit"]');
    const errorBox = form.querySelector(".form-error");
    submit.classList.add("loading");
    errorBox.textContent = "";
    try {
      const data = await api("/api/auth/reset-password", { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(form))) });
      form.reset();
      window.history.replaceState({}, "", window.location.pathname);
      showToast(data.message);
      selectAuthTab("login");
    } catch (error) {
      errorBox.textContent = error.message;
    } finally {
      submit.classList.remove("loading");
    }
  });

  document.querySelector("[data-resend-verification]")?.addEventListener("click", async () => {
    try {
      const data = await api("/api/auth/resend-verification", { method: "POST", body: "{}" });
      showToast(data.message);
      if (data.verificationUrl) console.info("Local verification link:", data.verificationUrl);
    } catch (error) {
      showToast(error.message, true);
    }
  });

  const startCheckout = async (planId, button = null) => {
    if (!state.user) {
      state.pendingPlan = planId;
      openAuth("register");
      return;
    }
    button?.classList.add("loading");
    try {
      const billing = document.querySelector("[data-billing].active")?.dataset.billing || "monthly";
      const result = await api("/api/payments/checkout", { method: "POST", body: JSON.stringify({ planId, billing }) });
      if (result.mode === "demo") {
        await loadAccount();
        showToast(result.message);
        button?.classList.remove("loading");
        return;
      }
      if (result.mode !== "razorpay" || !window.Razorpay) throw new Error("Razorpay Checkout could not be loaded.");
      const checkout = new window.Razorpay({
        key: result.keyId,
        order_id: result.orderId,
        amount: result.amount,
        currency: result.currency,
        name: result.name,
        description: result.description,
        prefill: result.prefill,
        theme: result.theme,
        retry: { enabled: true },
        modal: {
          confirm_close: true,
          ondismiss: () => {
            button?.classList.remove("loading");
            showToast("Payment window closed. No payment was made.", true);
          },
        },
        handler: async (response) => {
          try {
            const verified = await api("/api/payments/verify", { method: "POST", body: JSON.stringify(response) });
            state.membership = verified.membership;
            renderAccount();
            showToast(verified.message);
          } catch (error) {
            showToast(error.message, true);
          } finally {
            button?.classList.remove("loading");
          }
        },
      });
      checkout.on("payment.failed", (response) => {
        button?.classList.remove("loading");
        showToast(response.error?.description || "Payment failed. Please try again.", true);
      });
      checkout.open();
    } catch (error) {
      showToast(error.message, true);
      button?.classList.remove("loading");
    }
  };

  document.querySelectorAll(".checkout-button").forEach((button) => {
    button.addEventListener("click", () => startCheckout(button.dataset.plan, button));
  });

  document.querySelector(".account-logout")?.addEventListener("click", async () => {
    try {
      await api("/api/auth/logout", { method: "POST", body: "{}" });
      state.user = null;
      state.membership = null;
      renderAccount();
      closeAppModals();
      showToast("You are logged out.");
    } catch (error) {
      showToast(error.message, true);
    }
  });

  document.querySelector(".cancel-membership")?.addEventListener("click", async (event) => {
    if (!window.confirm("Stop this membership after the current paid period? Your access will continue until the displayed end date.")) return;
    event.currentTarget.classList.add("loading");
    try {
      const data = await api("/api/membership/cancel", { method: "POST", body: "{}" });
      state.membership = data.membership;
      renderAccount();
      showToast("Your membership will end after the current paid period.");
    } catch (error) {
      showToast(error.message, true);
    } finally {
      event.currentTarget.classList.remove("loading");
    }
  });

  document.querySelector("#lead-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const submit = form.querySelector('button[type="submit"]');
    submit.classList.add("loading");
    try {
      const result = await api("/api/leads", { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(form))) });
      form.reset();
      showToast(result.message);
    } catch (error) {
      showToast(error.message, true);
    } finally {
      submit.classList.remove("loading");
    }
  });

  const payment = new URLSearchParams(window.location.search).get("payment");
  if (payment === "success") {
    showToast("Payment successful. Your membership is active!");
    window.history.replaceState({}, "", window.location.pathname + window.location.hash);
  } else if (payment === "cancelled") {
    showToast("Checkout was canceled. No payment was made.", true);
    window.history.replaceState({}, "", window.location.pathname + window.location.hash);
  }
  const verified = new URLSearchParams(window.location.search).get("verified");
  const resetToken = new URLSearchParams(window.location.search).get("reset_token");
  if (verified === "1") {
    showToast("Email verified successfully.");
    window.history.replaceState({}, "", window.location.pathname);
  } else if (verified === "invalid") {
    showToast("That verification link is invalid or expired.", true);
    window.history.replaceState({}, "", window.location.pathname);
  }
  if (resetToken) {
    document.querySelector('#reset-form input[name="token"]').value = resetToken;
    openAuth("reset");
  }

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeAppModals();
  });

  loadAccount();
});
