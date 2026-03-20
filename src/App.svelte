<script>
  //import BubbleChart from "./lib/BubbleChart.svelte";
  import MentalBubbles from "./lib/MentalBubbles.svelte";
  import { tasks } from "./lib/tasks";
  console.log("Bubble v1");
</script>

<main>
  <h2>Aufgaben und Folgen</h2>
  <p>Ein To-do ist nicht gleich ein To-do - die meisten Alltagsaufgaben ziehen andere Aufgaben nach sich.</p>
  <MentalBubbles {tasks}></MentalBubbles>
</main>

<style lang="scss">
</style>
