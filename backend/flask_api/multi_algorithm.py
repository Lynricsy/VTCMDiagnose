import math
from itertools import combinations

import numpy as np


class DiagnosticSystem:
    def __init__(self, disease_symptoms):
        self.disease_symptoms = disease_symptoms
        self.all_symptoms = set().union(*disease_symptoms.values())

    def _get_candidate_diseases(self, current_symptoms):
        candidate_diseases = {}
        for disease, symptoms in self.disease_symptoms.items():
            intersection = current_symptoms & symptoms
            if intersection:
                candidate_diseases[disease] = symptoms
        return candidate_diseases

    def calculate_next_n_symptoms(
        self,
        current_symptoms,
        n,
        method="greedy",
        denied_symptoms=None,
    ):
        if denied_symptoms is None:
            denied_symptoms = set()

        candidate_diseases = self._get_candidate_diseases(current_symptoms)
        available_symptoms = self.all_symptoms - current_symptoms

        if len(available_symptoms) < n:
            return available_symptoms

        if method == "greedy":
            return self._greedy_selection(
                current_symptoms,
                candidate_diseases,
                available_symptoms,
                n,
                denied_symptoms,
            )
        if method == "exhaustive":
            return self._exhaustive_search(
                current_symptoms,
                candidate_diseases,
                available_symptoms,
                n,
                denied_symptoms,
            )
        if method == "genetic":
            return self._genetic_algorithm(
                current_symptoms,
                candidate_diseases,
                available_symptoms,
                n,
                denied_symptoms,
            )
        raise ValueError("Unknown method")

    def _greedy_selection(
        self,
        current_symptoms,
        candidate_diseases,
        available_symptoms,
        n,
        denied_symptoms,
    ):
        selected_symptoms = set()
        symptoms_list = list(available_symptoms)

        def symptom_score(symptom):
            score = self._calculate_symptom_importance(
                symptom, current_symptoms, candidate_diseases
            )
            if symptom in denied_symptoms:
                score *= 0.5
            return score

        symptoms_list.sort(key=lambda symptom: symptom_score(symptom), reverse=True)

        for _ in range(n):
            if not symptoms_list:
                break

            best_score = float("-inf")
            best_symptom = None

            for symptom in symptoms_list:
                temp_symptoms = current_symptoms | selected_symptoms | {symptom}
                score = self._calculate_combined_score(
                    temp_symptoms, candidate_diseases
                )
                if symptom in denied_symptoms:
                    score *= 0.5

                if score > best_score:
                    best_score = score
                    best_symptom = symptom

            if best_symptom is not None:
                selected_symptoms.add(best_symptom)
                symptoms_list.remove(best_symptom)

        if len(selected_symptoms) < n:
            remaining = [symptom for symptom in symptoms_list if symptom not in selected_symptoms]
            remaining.sort(key=lambda symptom: symptom_score(symptom), reverse=True)
            for symptom in remaining:
                if len(selected_symptoms) >= n:
                    break
                selected_symptoms.add(symptom)

        return selected_symptoms

    def _exhaustive_search(
        self,
        current_symptoms,
        candidate_diseases,
        available_symptoms,
        n,
        denied_symptoms,
    ):
        best_score = float("-inf")
        best_combination = None

        def symptom_score(symptom):
            score = self._calculate_symptom_importance(
                symptom, current_symptoms, candidate_diseases
            )
            if symptom in denied_symptoms:
                score *= 0.5
            return score

        sorted_symptoms = sorted(
            available_symptoms, key=lambda symptom: symptom_score(symptom), reverse=True
        )

        for combo in combinations(sorted_symptoms, n):
            temp_symptoms = current_symptoms | set(combo)
            score = self._calculate_combined_score(temp_symptoms, candidate_diseases)
            denied_count = sum(
                1 for symptom in combo if symptom in denied_symptoms
            )
            score -= denied_count * 0.2
            if score > best_score:
                best_score = score
                best_combination = combo

        return set(best_combination) if best_combination else set()

    def _genetic_algorithm(
        self,
        current_symptoms,
        candidate_diseases,
        available_symptoms,
        n,
        denied_symptoms,
    ):
        population_size = 50
        generations = 30
        mutation_rate = 0.1
        elite_size = 5

        remaining_list = list(available_symptoms)
        population = [
            set(np.random.choice(remaining_list, n, replace=False))
            for _ in range(population_size)
        ]

        def fitness(individual):
            temp_symptoms = current_symptoms | individual
            base_score = self._calculate_combined_score(
                temp_symptoms, candidate_diseases
            )
            penalty = 0.2 * sum(
                1 for symptom in individual if symptom in denied_symptoms
            )
            return base_score - penalty

        for _ in range(generations):
            fitness_scores = [fitness(individual) for individual in population]
            elite_individuals = [
                population[index]
                for index in np.argsort(fitness_scores)[-elite_size:]
            ]

            new_population = elite_individuals[:]
            for _ in range((population_size - elite_size) // 2):
                parent1 = self._tournament_select(population, fitness_scores)
                parent2 = self._tournament_select(population, fitness_scores)

                child1, child2 = self._crossover(parent1, parent2, n)
                child1 = self._mutate(child1, available_symptoms, mutation_rate, n)
                child2 = self._mutate(child2, available_symptoms, mutation_rate, n)
                new_population.extend([child1, child2])

            population = new_population
            mutation_rate = max(0.01, mutation_rate * 0.95)
            population = [
                self._local_search(individual, current_symptoms, candidate_diseases)
                for individual in population
            ]

        return max(population, key=fitness)

    def _local_search(self, individual, current_symptoms, candidate_diseases):
        best_individual = individual.copy()
        best_score = self._calculate_combined_score(
            current_symptoms | individual, candidate_diseases
        )

        for symptom in list(individual):
            new_individual = individual.copy()
            new_individual.remove(symptom)
            remaining_symptoms = self.all_symptoms - current_symptoms - individual
            if remaining_symptoms:
                new_symptom = np.random.choice(list(remaining_symptoms))
                new_individual.add(new_symptom)
                score = self._calculate_combined_score(
                    current_symptoms | new_individual, candidate_diseases
                )
                if score > best_score:
                    best_score = score
                    best_individual = new_individual
        return best_individual

    def _calculate_symptom_importance(
        self, symptom, current_symptoms, candidate_diseases
    ):
        temp_symptoms = current_symptoms | {symptom}
        return self._calculate_combined_score(temp_symptoms, candidate_diseases)

    def _calculate_combined_score(self, symptoms, candidate_diseases):
        info_gain = self._calculate_total_information_gain(symptoms, candidate_diseases)
        coverage_score = self._calculate_coverage_score(symptoms, candidate_diseases)
        independence_score = self._calculate_independence_score(symptoms)
        return 0.4 * info_gain + 0.4 * coverage_score + 0.2 * independence_score

    def _calculate_total_information_gain(self, symptoms, candidate_diseases):
        if len(candidate_diseases) == 0:
            return 0

        initial_entropy = math.log2(len(candidate_diseases))
        subgroups = self._split_by_symptoms(symptoms, candidate_diseases)
        conditional_entropy = 0
        total = len(candidate_diseases)

        for subgroup in subgroups:
            prob = len(subgroup) / total
            if prob > 0:
                conditional_entropy -= prob * math.log2(prob)
        return initial_entropy - conditional_entropy

    def _calculate_coverage_score(self, symptoms, candidate_diseases):
        total_coverage = 0
        for _, disease_symptoms in candidate_diseases.items():
            coverage = len(symptoms & disease_symptoms) / len(disease_symptoms)
            total_coverage += coverage
        return total_coverage / len(candidate_diseases) if candidate_diseases else 0

    def _calculate_independence_score(self, symptoms):
        if len(symptoms) <= 1:
            return 1.0

        mutual_info = 0
        for symptom_left, symptom_right in combinations(symptoms, 2):
            mutual_info += self._calculate_mutual_information(
                symptom_left, symptom_right
            )
        return 1.0 / (1.0 + mutual_info)

    def _calculate_mutual_information(self, symptom1, symptom2):
        count_both = 0
        count_s1 = 0
        count_s2 = 0
        total = len(self.disease_symptoms)

        for symptoms in self.disease_symptoms.values():
            has_s1 = symptom1 in symptoms
            has_s2 = symptom2 in symptoms
            if has_s1 and has_s2:
                count_both += 1
            if has_s1:
                count_s1 += 1
            if has_s2:
                count_s2 += 1

        if count_both == 0:
            return 0

        p_both = count_both / total
        p_s1 = count_s1 / total
        p_s2 = count_s2 / total
        if p_both == 0 or p_s1 == 0 or p_s2 == 0:
            return 0
        return p_both * math.log2(p_both / (p_s1 * p_s2))

    def _split_by_symptoms(self, symptoms, candidate_diseases):
        groups = {}
        for disease, disease_symptoms in candidate_diseases.items():
            key = tuple(symptom in disease_symptoms for symptom in symptoms)
            groups.setdefault(key, []).append(disease)
        return list(groups.values())

    def _tournament_select(self, population, fitness_scores, tournament_size=3):
        indices = np.random.choice(len(population), tournament_size)
        tournament_fitness = [fitness_scores[index] for index in indices]
        winner_index = indices[np.argmax(tournament_fitness)]
        return population[winner_index]

    def _crossover(self, parent1, parent2, n):
        combined = list(parent1 | parent2)
        if len(combined) > n:
            np.random.shuffle(combined)
            combined = combined[:n]
        while len(combined) < n:
            remaining = (parent1 | parent2) - set(combined)
            if not remaining:
                break
            combined.append(np.random.choice(list(remaining)))
        return set(combined), set(combined)

    def _mutate(self, individual, available_symptoms, mutation_rate, n):
        if np.random.random() < mutation_rate:
            available = list(available_symptoms - individual)
            if available:
                symptom_to_replace = np.random.choice(list(individual))
                new_symptom = np.random.choice(available)
                individual.remove(symptom_to_replace)
                individual.add(new_symptom)
        return individual

    def get_disease_match_scores(self, current_symptoms):
        scores = {}
        for disease, symptoms in self.disease_symptoms.items():
            scores[disease] = len(current_symptoms & symptoms)
        return scores
