import { createContext, useContext } from 'react';
export const BuiltinChecksContext = createContext(false);
export const useBuiltinChecks = () => useContext(BuiltinChecksContext);
export const AgentSetupContext = createContext(false);
export const useAgentSetup = () => useContext(AgentSetupContext);
export const OperatorContext = createContext(false);
export const useOperatorControl = () => useContext(OperatorContext);
export const ActivityContext = createContext(false);
export const useActivityEnabled = () => useContext(ActivityContext);
