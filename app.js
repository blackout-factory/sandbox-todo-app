const taskForm = document.getElementById("task-form");
const taskInput = document.getElementById("task-input");
const taskList = document.getElementById("task-list");

taskForm.addEventListener("submit", (event) => {
  event.preventDefault();

  const task = taskInput.value.trim();
  if (!task) return;

  const item = document.createElement("li");
  item.textContent = task;
  taskList.append(item);
  taskInput.value = "";
});
