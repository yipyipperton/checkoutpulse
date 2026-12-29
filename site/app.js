const list = document.getElementById("sample-list");
const frame = document.getElementById("report-frame");

if (list && frame) {
  list.addEventListener("click", (event) => {
    const link = event.target.closest("a");
    if (!link) return;
    event.preventDefault();
    frame.src = link.getAttribute("href");
    for (const item of list.querySelectorAll("a")) item.classList.remove("active");
    link.classList.add("active");
  });
}
