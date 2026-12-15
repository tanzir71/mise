import { createContext, useContext } from 'react';
export const StartServiceContext = createContext(false);
export const useStartService = () => useContext(StartServiceContext);
