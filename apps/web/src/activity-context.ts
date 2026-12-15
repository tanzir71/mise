import { createContext, useContext } from 'react';
export const ActivityContext = createContext(false);
export const useActivityEnabled = () => useContext(ActivityContext);
