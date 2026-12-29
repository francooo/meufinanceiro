/* Menu do celular. O CSS é o da página de vendas (.nav.is-open). */
const nav = document.querySelector(".nav");
const botao = nav.querySelector(".nav__toggle");
const abrir = (aberto) => {
  nav.classList.toggle("is-open", aberto);
  document.body.classList.toggle("nav-locked", aberto);
  botao.setAttribute("aria-expanded", String(aberto));
};
botao.addEventListener("click", () => abrir(!nav.classList.contains("is-open")));
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && nav.classList.contains("is-open")) { abrir(false); botao.focus(); }
});
