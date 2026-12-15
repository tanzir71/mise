import {createContext,useContext} from 'react';
export const StaffTeamContext=createContext(false);
export const useStaffTeamEnabled=()=>useContext(StaffTeamContext);
export const StaffGroupContext=createContext(false);
export const useStaffGroupEnabled=()=>useContext(StaffGroupContext);
