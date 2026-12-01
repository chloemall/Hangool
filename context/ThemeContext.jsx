import { createContext, useContext, useState } from "react";
import { Appearance } from "react-native";

const ThemeContext = createContext(undefined);

export function ThemeProvider({ children }) {
  const systemTheme = Appearance.getColorScheme() || "light";
  const [theme, setTheme] = useState(systemTheme);

  const toggleTheme = () => {
    setTheme(prev => (prev === "light" ? "dark" : "light"));
  };

  const colors = {
    background: theme === "dark" ? "#000" : "#fff",
    text: theme === "dark" ? "#fff" : "#000",
    card: theme === "dark" ? "#121212" : "#f9f9f9",
  };

  return (
    <ThemeContext.Provider value={{ theme, toggleTheme, colors }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error("useTheme must be used inside ThemeProvider");
  }
  return context;
}
