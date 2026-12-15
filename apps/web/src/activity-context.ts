import { createContext, useContext } from 'react';
export const OperatorContext = createContext(false);
export const useOperatorControl = () => useContext(OperatorContext);
export const ActivityContext = createContext(false);
export const useActivityEnabled = () => useContext(ActivityContext);
