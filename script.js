(function () {
  "use strict";

  const form = document.getElementById("loginForm");
  const email = document.getElementById("email");
  const password = document.getElementById("password");
  const togglePass = document.getElementById("togglePass");
  const submitBtn = document.getElementById("submitBtn");
  const remember = document.getElementById("remember");

  // Kalau sudah login, langsung ke dashboard
  fetch("/api/me")
    .then((res) => {
      if (res.ok) location.replace("/dashboard.html");
    })
    .catch(() => {});

  // Tampilkan / sembunyikan kata sandi
  togglePass.addEventListener("click", function () {
    const isHidden = password.type === "password";
    password.type = isHidden ? "text" : "password";
    togglePass.setAttribute(
      "aria-label",
      isHidden ? "Sembunyikan kata sandi" : "Tampilkan kata sandi"
    );
  });

  function setInvalid(input, message) {
    const field = input.closest(".field");
    if (message) {
      field.classList.add("invalid");
      field.querySelector(".error").textContent = message;
    } else {
      field.classList.remove("invalid");
      field.querySelector(".error").textContent = "";
    }
  }

  function validateEmail() {
    const value = email.value.trim();
    if (!value) return "Email wajib diisi.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return "Format email tidak valid.";
    return "";
  }

  function validatePassword() {
    const value = password.value;
    if (!value) return "Kata sandi wajib diisi.";
    if (value.length < 6) return "Kata sandi minimal 6 karakter.";
    return "";
  }

  email.addEventListener("blur", () => setInvalid(email, validateEmail()));
  password.addEventListener("blur", () => setInvalid(password, validatePassword()));

  email.addEventListener("input", function () {
    if (email.closest(".field").classList.contains("invalid")) {
      setInvalid(email, validateEmail());
    }
  });
  password.addEventListener("input", function () {
    if (password.closest(".field").classList.contains("invalid")) {
      setInvalid(password, validatePassword());
    }
  });

  // Tampilkan pesan error umum di bawah tombol
  let formError = document.getElementById("formError");
  if (!formError) {
    formError = document.createElement("p");
    formError.id = "formError";
    formError.className = "form-error";
    formError.setAttribute("role", "alert");
    form.appendChild(formError);
  }

  function showFormError(message) {
    formError.textContent = message || "";
    formError.style.display = message ? "block" : "none";
  }

  form.addEventListener("submit", async function (e) {
    e.preventDefault();
    showFormError("");

    const errEmail = validateEmail();
    const errPass = validatePassword();
    setInvalid(email, errEmail);
    setInvalid(password, errPass);

    if (errEmail || errPass) {
      (errEmail ? email : password).focus();
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = "Memproses...";

    try {
      const res = await fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: email.value.trim(),
          password: password.value,
          remember: !!(remember && remember.checked),
        }),
      });

      const data = await res.json().catch(() => ({}));

      if (res.ok && data.ok) {
        submitBtn.textContent = "Berhasil!";
        location.replace("/dashboard.html");
        return;
      }

      if (data.fieldErrors) {
        if (data.fieldErrors.email) setInvalid(email, data.fieldErrors.email);
        if (data.fieldErrors.password) setInvalid(password, data.fieldErrors.password);
      }
      showFormError(data.message || "Gagal masuk. Coba lagi.");
      password.focus();
    } catch {
      showFormError("Tidak dapat terhubung ke server. Pastikan server berjalan.");
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = "Masuk";
    }
  });
})();
