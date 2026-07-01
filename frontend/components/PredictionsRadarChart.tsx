"use client";

import {
  Chart as ChartJS,
  Filler,
  Legend,
  LineElement,
  PointElement,
  RadialLinearScale,
  Tooltip,
  type ChartOptions,
} from "chart.js";
import { Radar } from "react-chartjs-2";

ChartJS.register(RadialLinearScale, PointElement, LineElement, Filler, Tooltip, Legend);

interface PredictionsRadarChartProps {
  predictions: [string, number][];
}

export default function PredictionsRadarChart({ predictions }: PredictionsRadarChartProps) {
  if (predictions.length === 0) return null;

  const labels = predictions.map(([label]) => label);
  const values = predictions.map(([, prob]) => Math.round(prob * 1000) / 10);

  const data = {
    labels,
    datasets: [
      {
        label: "Score (%)",
        data: values,
        backgroundColor: "rgba(37, 99, 235, 0.18)",
        borderColor: "rgba(37, 99, 235, 0.9)",
        pointBackgroundColor: "rgba(37, 99, 235, 1)",
        borderWidth: 2,
      },
    ],
  };

  const options = {
    responsive: true,
    maintainAspectRatio: true,
    scales: {
      r: {
        min: 0,
        max: 100,
        ticks: {
          stepSize: 25,
          color: "#667085",
          backdropColor: "transparent",
          font: { size: 9 },
        },
        grid: { color: "#e4e8f0" },
        angleLines: { color: "#e4e8f0" },
        pointLabels: {
          color: "#101828",
          font: { size: 10 },
        },
      },
    },
    plugins: {
      legend: { display: false },
      tooltip: {
        callbacks: {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          label: (ctx: any) => ` ${ctx.raw}%`,
        },
      },
    },
  };

  return (
    <div className="radar-wrap">
      <Radar data={data} options={options as ChartOptions<"radar">} />
    </div>
  );
}
