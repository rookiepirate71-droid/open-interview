import {
  createContext,
  useContext,
  useMemo,
  useReducer,
  type ReactNode,
} from "react";
import {
  initialState,
  reduce,
  type StoreAction,
  type StoreState,
} from "./store";
import { readStartupInterviewMode } from "./interviewMode";

type Store = {
  state: StoreState;
  dispatch: (action: StoreAction) => void;
};

const StoreContext = createContext<Store | undefined>(undefined);

export function StoreProvider({ children }: { children: ReactNode }) {
  // The stored answer mode is restored during the first render rather than in an
  // effect. The resume effect runs in the same commit as mount and reads the mode
  // to decide whether to reopen the microphone, so an effect-based restore would
  // run too late: a reloaded text interview would come back as voice and record
  // the candidate.
  const initial = useMemo(
    () => ({ ...initialState, interviewMode: readStartupInterviewMode() }),
    [],
  );
  // `useReducer` keeps `dispatch` referentially stable for the life of the
  // provider. A fresh closure per render looks harmless, but effects that list
  // `dispatch` in their dependency array then re-run after every state change;
  // the startup effect would call the IPC handlers again, dispatch again, and
  // spin forever. That is what kept the packaged window from ever painting.
  const [state, dispatch] = useReducer(reduce, initial);
  const value = useMemo<Store>(() => ({ state, dispatch }), [state]);
  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): Store {
  const store = useContext(StoreContext);
  if (!store) {
    throw new Error("The renderer store is missing above this component");
  }
  return store;
}