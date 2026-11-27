import { router, useNavigation } from "expo-router";

// Whether the screen right below this one in the stack is `name` (with these params). Stickers and
// "My sticker packs" open each other; going back instead of pushing keeps them from piling up.
export function isBelow(state, name, params = {}) {
  const routes = state?.routes ?? [];
  const below = routes[routes.length - 2];
  return Boolean(below && below.name === name && Object.entries(params).every(([key, value]) => below.params?.[key] === value));
}

// open(name, href, params): goes back to that screen when it is right below, otherwise pushes it.
export function useOpen() {
  const navigation = useNavigation();
  return (name, href, params) => {
    if (isBelow(navigation.getState?.(), name, params)) router.back();
    else router.push(href);
  };
}
