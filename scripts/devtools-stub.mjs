// Ink only imports react-devtools-core when DEV=true and the optional peer is
// installed. Providing a tiny stub lets esbuild inline it into the standalone
// bundle without pulling in the devtools package.
export default {
  initialize() {},
  connectToDevTools() {},
};
