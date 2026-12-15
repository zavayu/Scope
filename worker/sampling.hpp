#pragma once
#include "model.hpp"

// Evaluate filters on a private copy. Preview and lens calls never consume RNG.
J distribution(Model &m, const float *x, const J &s, mt19937 *rng = nullptr,
               int forced = -1, int watch = -1) {
  int n = m.count, k = s.value("k", 40);
  double temp = s.value("temp", 0.), p = s.value("p", .95);
  require(k >= 0 && k <= 1000 && temp >= 0 && temp <= 5 && p >= .001 && p <= 1,
          "Invalid sampling settings");
  if (!k)
    k = n;
  k = min(k, n);
  vector<int> ids(n);
  iota(ids.begin(), ids.end(), 0);
  int wanted = min(n, max(8, temp > 0 ? k : 1));
  auto better = [&](int a, int b) {
    return x[a] == x[b] ? a < b : x[a] > x[b];
  };
  for (int i : ids)
    require(isfinite(x[i]), "Non-finite logits");
  if (wanted < n)
    nth_element(ids.begin(), ids.begin() + wanted, ids.end(), better);
  sort(ids.begin(), ids.begin() + wanted, better);
  double peak = x[ids.front()], z = 0, weighted = 0;
  vector<double> raw(n), post(n);
  for (int i = 0; i < n; i++) {
    double diff = x[i] - peak;
    raw[i] = exp(diff);
    z += raw[i];
    weighted += raw[i] * diff;
  }
  int kept = 1, choice = ids.front();
  if (temp > 0) {
    double sum = 0;
    for (int i = 0; i < k; i++)
      sum += post[ids[i]] = exp((x[ids[i]] - peak) / temp);
    double mass = 0;
    kept = 0;
    while (kept < k && mass < p * sum)
      mass += post[ids[kept++]];
    for (int i = 0; i < k; i++)
      post[ids[i]] = i < kept ? post[ids[i]] / mass : 0;
    if (rng) {
      double draw = generate_canonical<double, 53>(*rng);
      for (int i = 0; i < kept; i++) {
        choice = ids[i];
        if ((draw -= post[choice]) <= 0)
          break;
      }
    }
  } else
    post[choice] = 1;
  if (forced >= 0) {
    require(forced < n, "Invalid branch ID");
    choice = forced;
  }
  auto token = [&](int i) {
    return J{{"id", i},
             {"piece", m.piece(i)},
             {"logit", x[i]},
             {"prob", raw[i] / z},
             {"post", post[i]}};
  };
  J top = J::array();
  for (int i = 0; i < min(8, n); i++)
    top.push_back(token(ids[i]));
  J result = {{"token", token(choice)},
              {"top", move(top)},
              {"kept", kept},
              {"forced", forced >= 0},
              {"entropy", (log(z) - weighted / z) / log(2.)},
              {"margin", (raw[ids[0]] - raw[ids[1]]) / z}};
  if (watch >= 0) {
    result["tracked"] = raw[watch] / z;
    result["rank"] = 1 + count_if(ids.begin(), ids.end(),
                                  [&](int i) { return better(i, watch); });
  }
  return result;
}
