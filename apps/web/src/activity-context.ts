import { createContext, useContext } from 'react';
export const AgentSetupContext = createContext(false);
export const useAgentSetup = () => useContext(AgentSetupContext);
export const OperatorContext = createContext(false);
export const useOperatorControl = () => useContext(OperatorContext);
export const ActivityContext = createContext(false);
export const useActivityEnabled = () => useContext(ActivityContext);
