import { onActivated, onDeactivated, type Ref, ref } from "vue";

// The parts of a project that isn't chosen stay alive outside the page. Timers and listeners must ask this first.
export function useActive(): Readonly<Ref<boolean>> {
  const isActive = ref(true);
  onActivated(() => (isActive.value = true));
  onDeactivated(() => (isActive.value = false));
  return isActive;
}
